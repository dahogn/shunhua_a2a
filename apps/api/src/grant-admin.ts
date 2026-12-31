import { Database } from './database.js'

const id = process.argv[2]
if (!id) throw new Error(process.env.SHUNHUA_LANG === 'en' ? 'Specify a user ID.' : '请指定用户 ID')
const db = new Database()
try {
  const user = await db.user.update({
    where: { id, disabled: false },
    data: { role: 'ADMIN' },
    select: { id: true, role: true },
  })
  console.log(user)
} finally {
  await db.$disconnect()
}
