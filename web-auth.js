/**
 * Require an authenticated owner on both DSH Web route contracts.
 * Newer carriers pass the admitted Peer to handlers; published older carriers
 * pass only (req, res), so their public Connection.admit(req) must authenticate
 * the actual request. Never substitute connection.browserPeer for admission.
 */
export function requireOwner(ctx, req, res, admittedPeer, onAdmitted) {
  let peer = admittedPeer
  let status
  try {
    if (peer === undefined) {
      const connection = ctx.get('connection')
      if (typeof connection?.admit !== 'function') status = 503
      else {
        const admission = connection.admit(req)
        if (admission && 'rejection' in admission) {
          status = [401, 403, 503].includes(admission.rejection) ? admission.rejection : 503
        } else peer = admission?.peer
      }
    }
    if (status === undefined) {
      if (peer?.signal?.aborted) status = 401
      else if (peer?.principal?.kind !== 'owner') status = 403
    }
  } catch {
    // Fail closed without disclosing credential or runtime diagnostics.
    status = 503
  }
  if (status === undefined) {
    onAdmitted?.(peer)
    return true
  }
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify({
    code: status === 401 ? 'unauthorized' : status === 503 ? 'authentication-unavailable' : 'forbidden',
    message: status === 503 ? 'Authentication service unavailable.' : 'Owner access required.',
  }))
  return false
}
