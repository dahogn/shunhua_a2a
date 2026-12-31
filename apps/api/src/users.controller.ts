import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import type { PlatformUser, Workspace } from '@shunhua/contracts'
import { Auth, Viewer, ViewerSession } from './auth.js'
import { Database } from './database.js'
import { accountSecurity, signOutOthers } from './identity.js'
import { listUsers, logs, userDetail } from './admin-queries.js'
import { changeUser, changeUsers, createUser, revokeAccess } from './admin-users.js'

@Controller()
export class SessionController {
  constructor(@Inject(Auth) private readonly auth: Auth) {}

  @Get('session')
  async session(@Headers() headers: Request['headers']) {
    return { signedIn: Boolean(await this.auth.resolveViewer(headers)) }
  }
}

@Controller()
@UseGuards(Auth)
export class UsersController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('me')
  async me(@Viewer() user: PlatformUser): Promise<Workspace> {
    if (user.mustChangePassword) return { user, memberships: [], invitations: [] }
    const where = { userId: user.id }
    const space = { select: { id: true, name: true } }
    const [rows, invitations] = await this.db.$transaction(
      [
        this.db.spaceMember.findMany({
          where,
          select: {
            space: {
              select: {
                ...space.select,
                accessRevision: true,
                retentionSeconds: true,
                listed: true,
                description: true,
                listingRevision: true,
                _count: { select: { joinRequests: { where: { rejected: false } } } },
              },
            },
            role: true,
          },
          orderBy: { joinedAt: 'asc' },
        }),
        this.db.invitation.findMany({
          where,
          select: { id: true, space },
          orderBy: { createdAt: 'desc' },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    )
    const memberships = rows.map(({ role, space: { _count, ...space } }) => ({
      role,
      space,
      ...(role !== 'MEMBER' && { pendingRequests: _count.joinRequests }),
    }))
    return { user, memberships, invitations }
  }

  @Get('me/security')
  security(
    @Viewer() user: PlatformUser,
    @ViewerSession() current: string,
    @Headers('x-shunhua-viewer') viewer: string,
  ) {
    if (viewer !== user.id) throw new ForbiddenException('登录账号已更改，请刷新页面')
    return accountSecurity(this.db, user.id, current)
  }

  @Post('me/sessions/revoke')
  revokeSessions(
    @Viewer() user: PlatformUser,
    @ViewerSession() current: string,
    @Headers('x-shunhua-viewer') viewer: string,
    @Body() body: unknown,
  ) {
    if (viewer !== user.id) throw new ForbiddenException('登录账号已更改，请刷新页面')
    return signOutOthers(this.db, user.id, current, body)
  }

  @Get('admin/users')
  users(@Viewer() user: PlatformUser, @Query() query: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return listUsers(this.db, query)
  }

  @Get('admin/users/:id')
  detail(@Viewer() user: PlatformUser, @Param('id') id: string) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return userDetail(this.db, id)
  }

  @Get('admin/logs')
  logs(@Viewer() user: PlatformUser, @Query() query: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return logs(this.db, query)
  }

  @Post('admin/users')
  create(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return createUser(this.db, user.id, body)
  }

  @Post('admin/users/export')
  export(@Viewer() user: PlatformUser, @Query() query: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return listUsers(this.db, query, user.id)
  }

  @Patch('admin/users')
  batch(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return changeUsers(this.db, user.id, body)
  }

  @Patch('admin/users/:id')
  edit(@Viewer() user: PlatformUser, @Param('id') id: string, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return changeUser(this.db, user.id, id, body)
  }

  @Post('admin/users/:id/revoke')
  revoke(@Viewer() user: PlatformUser, @Param('id') id: string, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return revokeAccess(this.db, user.id, id, body)
  }
}
