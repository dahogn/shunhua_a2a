import MiniSearch from 'minisearch'

export async function setup(dialog, sections, english) {
  const input = dialog.querySelector('input')
  const status = dialog.querySelector('p')
  const list = dialog.querySelector('ul')
  const row = dialog.querySelector('template').content
  const segmenter =
    Intl.Segmenter && new Intl.Segmenter(english ? 'en' : 'zh', { granularity: 'word' })
  const index = new MiniSearch({
    idField: 'url',
    fields: ['label', 'text'],
    storeFields: ['label', 'summary'],
    tokenize: (text) =>
      segmenter
        ? Array.from(segmenter.segment(text))
            .filter((s) => s.isWordLike)
            .map((s) => s.segment)
        : (text.match(/\p{Script=Han}|[a-z0-9]+/giu) ?? []),
  })
  // 每篇文章只索引一次主标题，章节命中时直接进入对应小节。
  await index.addAllAsync(
    sections.map(({ url, title, heading, text }) => ({
      url,
      text,
      label: heading || title,
      summary: heading ? title : text,
    })),
    { chunkSize: 24 },
  )

  let active
  function select(link) {
    active?.removeAttribute('aria-current')
    active = link
    active?.setAttribute('aria-current', 'true')
    active?.scrollIntoView({ block: 'nearest' })
  }
  function update() {
    const query = input.value.trim()
    const results = query
      ? index
          .search(query, {
            boost: { label: 5 },
            prefix: true,
            combineWith: 'AND',
          })
          .slice(0, 12)
      : []
    list.replaceChildren()
    for (const { id, label, summary } of results) {
      const item = row.cloneNode(true)
      const link = item.querySelector('a')
      link.href = id
      link.querySelector('strong').textContent = label
      link.querySelector('small').textContent = summary.slice(0, 140)
      link.addEventListener('focus', () => select(link))
      link.addEventListener('click', () => dialog.close())
      list.append(item)
    }
    select(list.querySelector('a'))
    if (!query)
      status.textContent = english
        ? 'Search by title, section or keyword'
        : '输入标题、章节或正文关键词'
    else if (!results.length)
      status.textContent = english ? 'No matches found' : '没有找到匹配的内容'
    else
      status.textContent = english
        ? `Showing ${results.length}   ↑ ↓ Select   ↵ Open`
        : `显示 ${results.length} 条结果   ↑ ↓ 选择   ↵ 打开`
  }

  input.addEventListener('input', update)
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || !active) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const links = [...list.querySelectorAll('a')]
      const offset = event.key === 'ArrowDown' ? 1 : -1
      select(links[(links.indexOf(active) + offset + links.length) % links.length])
    }
  })
  update()
}
