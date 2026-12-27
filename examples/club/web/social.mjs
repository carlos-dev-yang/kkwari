import { art, bind, bindForm, button, clear, el, icon, stamp, test } from './ui.mjs'

// Associate a late confirmation with that edit only. Neither the form
// nor the submitted payload needs a new field to restore this notice.
const savedEarlier = new WeakSet()
const savedMessage = '앞서 보낸 글을 저장했습니다. 수정한 초안은 그대로 두었습니다.'

// A fresh object on every edit distinguishes even A → B → A and
// attachment-only changes. Keep data, never a detached editor, across menus.
function form(drafts, id, label, hint, submitId, caption, extra) {
  const field = test(el('textarea'), id)
  field.name = 'body'
  field.rows = 1
  field.ariaLabel = label
  field.placeholder = hint
  field.value = drafts.get(submitId)?.body ?? ''
  const submit = test(el('button', 'primary', caption), submitId)
  submit.type = 'submit'
  const note = test(el('output', 'edit-note'), submitId + '-note')
  if (savedEarlier.has(drafts.get(submitId))) note.value = savedMessage
  const root = el('form', 'compose', field, submit, note)
  const name = 'draft-' + submitId
  root.name = name
  root.method = 'post'
  function remember() {
    note.value = ''
    const input = { body: field.value, ...extra() }
    drafts.set(submitId, input)
    return input
  }
  root.oninput = function edit() {
    if (root.isConnected && root.oninput === edit) remember()
  }
  return {
    root, field, submit,
    update(run, action, busy) {
      if (!busy) submit.textContent = caption
      function send() {
        const sent = remember()
        submit.textContent = '확인 중'
        run(action, sent, () => {
          const current = document.forms.namedItem(name)
          const draft = drafts.get(submitId)
          if (draft === sent) {
            drafts.delete(submitId)
            current?.reset()
          } else if (draft) {
            savedEarlier.add(draft)
            if (current) current.querySelector('output').value = savedMessage
          }
        })()
      }
      bindForm(root, submit, action && send)
    },
  }
}

function composer(drafts) {
  const works = test(el('select'), 'post-sku')
  works.ariaLabel = '작품 첨부'
  const draft = form(drafts, 'post-body', '새 게시글', '작품, 전시, 프린트에 대해 자유롭게 이야기해요.',
    'publish', '게시하기', () => ({ sku: works.value }))
  draft.submit.before(el('div', 'choose', works, icon('down')))
  return {
    root: draft.root,
    draw({ row, actions, busy, run }) {
      if (works.length !== row.works.length + 1 || row.works.some((item, i) =>
        works[i + 1].value !== item.sku || works[i + 1].text !== item.title)) {
        const sku = drafts.get('publish')?.sku
        works.replaceChildren(new Option('첨부하기', 'none'), ...row.works.map(item => new Option(item.title, item.sku)))
        if (row.works.some(item => item.sku === sku)) works.value = sku
      }
      draft.update(run, actions.publish, busy)
    },
  }
}

function post(id, drafts) {
  const meta = el('div', 'byline')
  const copy = el('p', 'post-copy')
  const image = el('div', 'attachment')
  const like = button('like-' + id, 'text', '좋아요')
  const replies = button('replies-' + id, 'text', '댓글')
  const remove = button('delete-' + id, 'plain', '게시글 삭제', null, 'remove')
  const buttons = el('div', 'post-actions', like, replies, remove)
  const thread = el('div', 'thread')
  const reply = form(drafts, 'comment-body-' + id, '댓글 쓰기', '댓글을 남겨 주세요.',
    'comment-' + id, '댓글 등록', () => ({ postId: id }))
  const comments = el('div', 'comments', thread, reply.root)
  comments.hidden = !reply.field.value
  const root = test(el('article', 'post', image, el('div', 'post-main', meta, copy), buttons, comments), 'post-' + id)
  bind(replies, () => {
    comments.hidden = !comments.hidden
    replies.setAttribute('aria-expanded', String(!comments.hidden))
    if (!comments.hidden) reply.field.focus()
  })
  return {
    root,
    draw(entry, { row, actions, busy, run, confirm }) {
      meta.replaceChildren(el('strong', '', entry.author), el('small', '', stamp(entry.postedAt)))
      copy.textContent = entry.body
      const work = row.works.find(item => item.sku === entry.sku)
      image.hidden = !work
      image.replaceChildren(...(work ? [art(work.sku)] : []))
      if (work) meta.append(el('small', 'linked', work.title))
      like.replaceChildren(icon('heart'), String(entry.likes))
      like.ariaLabel = '좋아요 ' + entry.likes
      like.setAttribute('aria-pressed', String(entry.liked))
      bind(like, run(actions.like, { postId: id }))
      replies.replaceChildren(icon('replies'), String(entry.replyCount))
      replies.ariaLabel = '댓글 ' + entry.replyCount
      replies.setAttribute('aria-expanded', String(!comments.hidden))
      if (!entry.canDelete) remove.remove()
      else if (!buttons.contains(remove)) buttons.append(remove)
      bind(remove, entry.canDelete && confirm(actions.delete, { postId: id }, 'delete-confirm',
        '이 게시글을 삭제할까요?', '삭제하기'))
      thread.replaceChildren(...row.comments.filter(item => item.postId === id).map(item =>
        el('div', 'reply', el('strong', '', item.author), el('p', '', item.body), el('small', '', stamp(item.postedAt)))))
      reply.update(run, actions.comment, busy)
    },
  }
}

// Keep each draft and its native input node intact while the feed updates.
export function social(body, { drafts }) {
  const compose = composer(drafts)
  const sort = [button('sort-latest', '', '최신순'), button('sort-popular', '', '인기순')]
  const list = el('div', 'feed')
  const cards = new Map()
  const empty = el('p', 'empty', '첫 이야기를 남겨 보세요.')
  body.append(el('div', 'heading', el('h2', '', '커뮤니티'), el('div', 'toggle', ...sort)), compose.root, empty, list)
  return view => {
    const { row, actions, run } = view
    for (const [index, item] of sort.entries()) {
      const popular = index === 1
      item.setAttribute('aria-pressed', String(row.popular === popular))
      bind(item, run(actions.sort, { popular }))
    }
    compose.draw(view)
    empty.hidden = row.posts.length > 0
    const visible = new Set(row.posts.map(item => item.postId))
    for (const [key, input] of drafts) {
      if (input.postId && !visible.has(input.postId)) drafts.delete(key)
    }
    for (const [id, card] of cards) {
      if (visible.has(id)) continue
      clear(card.root)
      card.root.remove()
      cards.delete(id)
    }
    row.posts.forEach((entry, index) => {
      const id = entry.postId
      if (!cards.has(id)) cards.set(id, post(id, drafts))
      const card = cards.get(id)
      card.draw(entry, view)
      if (list.children[index] !== card.root) list.insertBefore(card.root, list.children[index] ?? null)
    })
  }
}
