// 这些凭证和委托标记只在各自的认证或关联通道中传递。
export const privateGatewayValue =
  /(?:shu_(?:user|agent)_|sh[cpt]_)[\w-]{43}|shl_[A-Za-z0-9+/]{40,128}={0,2}/
