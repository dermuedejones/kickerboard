// The same plain Markdown file ships in the ZIP and is bundled for offline use.
// Only the headings and lists in our release notes have special meaning.
export function readChangelog(markdown:string) {
  return markdown.replaceAll('\r','').split(/^## /m).slice(1).map(entry=>{
    const [heading,...parts]=entry.split(/^### /m)
    const [version,date,title]=heading.trim().split(' · ')
    const sections=parts.map(part=>{
      const [name,...lines]=part.trim().split(/^- /m)
      return {name:name.trim(),items:lines.map(line=>line.trim())}
    })
    return {version,date,title,sections}
  })
}
