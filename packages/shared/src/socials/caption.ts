export function captionWithLink(title: string, link: string | null, max?: number): string {
  const text = max === undefined ? title : title.slice(0, Math.max(0, max - (link ? link.length + 2 : 0)));
  return link ? `${text}\n\n${link}` : text;
}
