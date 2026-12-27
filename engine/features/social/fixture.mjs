// Deterministic single-entry service for isolated relay check cases only.
import { failure } from '../../../backend/common.mjs'
export function createService() {
  const posts = [],
    comments = [],
    operations = new Map()
  const works = [{ sku: 'blue', title: '블루 가든', unitKrw: 28000, mentions: 0 }]
  let revision = 1,
    revoked = false
  const fact = (reference, outcome, subject) => ({
    kind: 'fact',
    api: 1,
    data: structuredClone({
      reference,
      nextReference: 's' + revision,
      revision,
      outcome,
      subject,
      posts,
      comments,
      works,
    }),
  })
  return {
    stats: () => ({ socialWrites: revision - 1 }),
    revoke() {
      revoked = true
    },
    handle(principal, { action, input }) {
      if (revoked || principal.scope !== 'review') return failure('FORBIDDEN')
      if (action === 'social.read') return fact('read', 'read', 'none')
      const { reference, postId, sku, body, liked } = input
      if (action === 'social.status') return operations.get(reference) ?? failure('NOT_FOUND')
      if (reference !== 's' + revision) return failure('STALE_RESOURCE')
      const outcome = action.slice(7)
      if (outcome === 'publish') {
        posts.push({
          postId: 'p2',
          author: '한서윤',
          avatar: 'seoyun',
          postedAt: 200,
          body,
          sku,
          photo: 'none',
          mine: true,
          likes: 0,
          liked: false,
          replyCount: 0,
        })
      } else if (postId !== posts[0]?.postId) return failure('NOT_FOUND')
      else if (outcome === 'like') Object.assign(posts[0], { liked, likes: liked ? 1 : 0 })
      else if (outcome === 'comment') {
        comments.push({ postId, commentId: 'c4', author: '한서윤', body, postedAt: 202 })
        posts[0].replyCount++
      } else if (outcome === 'delete') {
        posts.length = comments.length = 0
      } else return failure('INVALID_INPUT')
      revision++
      const response = fact(reference, outcome, postId ?? 'p2')
      operations.set(reference, response)
      return response
    },
  }
}
