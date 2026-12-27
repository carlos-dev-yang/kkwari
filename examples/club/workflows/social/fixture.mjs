// Deterministic service for offline checks only. Each scenario starts with fresh data.
const failure = (code) => ({ kind: 'failure', code })

export function createService() {
  let posts = []
  let comments = []
  const operations = new Map()
  const works = [{ sku: 'blue', title: '블루 가든', unitKrw: 28000, mentions: 0 }]
  let revision = 1
  let revoked = false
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
    stats: () => ({ socialWrites: operations.size }),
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
      const subject = postId ?? 'p' + (revision + 1)
      const postedAt = 199 + revision
      if (outcome === 'publish') {
        posts.unshift({
          postId: subject,
          author: '한서윤',
          avatar: 'seoyun',
          postedAt,
          body,
          sku,
          photo: 'none',
          mine: true,
          likes: 0,
          liked: false,
          replyCount: 0,
        })
      } else {
        const post = posts.find((p) => p.postId === postId)
        if (!post) return failure('NOT_FOUND')
        if (outcome === 'like') Object.assign(post, { liked, likes: liked ? 1 : 0 })
        else if (outcome === 'comment') {
          comments.push({ postId, commentId: 'c' + (revision + 1), author: '한서윤', body, postedAt })
          post.replyCount++
        } else if (outcome === 'delete') {
          posts = posts.filter((p) => p.postId !== postId)
          comments = comments.filter((c) => c.postId !== postId)
        } else return failure('INVALID_INPUT')
      }
      revision++
      const response = fact(reference, outcome, subject)
      operations.set(reference, response)
      return response
    },
  }
}
