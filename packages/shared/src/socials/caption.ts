export function captionWithLink(title: string, link: string | null): string {
  return link ? `${title}\n\n${link}` : title;
}
