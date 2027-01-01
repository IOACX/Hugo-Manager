import type { Fields } from './contracts.ts';
import { parseArticleMarkdown } from './writing.ts';

const issueLabels = {
  missingTitle: ['补充能准确概括文章主题的标题。', 'Add a title that describes the topic.'],
  longTitle: ['标题较长，把最重要的信息放在前面，删掉重复用词。', 'Shorten the title and put the main point first.'],
  missingDescription: ['在文章简介中用一两句话写明读者能获得什么。', 'Write one or two sentences about what readers will learn.'],
  longDescription: ['精简文章简介，保留最有用的信息。', 'Shorten the description around the most useful details.'],
  headingOrder: ['正文小节从 H2 开始，子级按顺序递进。', 'Start with H2 sections and avoid skipping heading levels.'],
  missingHeadings: ['长文可用小标题分段，方便快速浏览。', 'Add headings to help readers skim longer articles.'],
  imageAlt: ['检查缺少替代文字的图片。有信息的图片应写清内容，纯装饰图可留空。', 'Describe informative images in alt text. Decorative images can have empty alt text.'],
  internalLinks: ['有相关内容时，添加使用描述性文字的链接，优先链接站内文章。', 'Use descriptive links to relevant material, preferably related posts on your site.']
} as const;

export type SeoIssue = keyof typeof issueLabels;
export const seoAdvice = (issue: SeoIssue): readonly [string, string] => issueLabels[issue];

export function analyzePostSeo(fields: Pick<Fields, 'title' | 'description'>, body: string, siteUrl = '') {
  const issues: SeoIssue[] = [];
  let possible = 0;
  let earned = 0;
  const check = (weight: number, issue?: SeoIssue) => {
    possible += weight;
    if (issue) issues.push(issue);
    else earned += weight;
  };
  const title = fields.title.trim();
  const description = fields.description?.trim() ?? '';
  check(25, !title ? 'missingTitle' : Array.from(title).length > 70 ? 'longTitle' : undefined);
  check(25, !description ? 'missingDescription' : Array.from(description).length > 170 ? 'longDescription' : undefined);

  const tokens = parseArticleMarkdown(body);
  const levels = tokens.filter(token => token.type === 'heading_open').map(token => Number(token.tag.slice(1)));
  const unordered = levels.some((level, index) => level === 1 || level > (levels[index - 1] ?? 1) + 1);
  const paragraphCount = tokens.filter(token => token.type === 'paragraph_open' && token.level === 0).length;
  if (levels.length || paragraphCount >= 5) check(20, unordered ? 'headingOrder' : !levels.length ? 'missingHeadings' : undefined);

  const inline = tokens.flatMap(token => token.children ?? []);
  const images = inline.filter(token => token.type === 'image');
  const missingAlt = images.filter(token => !token.content.trim()).length;
  if (images.length) check(15, missingAlt ? 'imageAlt' : undefined);

  const site = URL.parse(siteUrl);
  const links = inline.filter(token => token.type === 'link_open').map(token => token.attrGet('href') ?? '')
    .filter(href => href && !href.startsWith('#') && !/^(?:mailto|tel):/i.test(href));
  const internalLinks = links.filter(href => /^\/(?!\/)|^\.{1,2}\//.test(href) ||
    !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href) || (site && URL.parse(href, site)?.origin === site.origin)).length;
  if (body.trim()) check(15, links.length ? undefined : 'internalLinks');

  return { score: Math.round(100 * earned / possible), issues, imageCount: images.length, missingAlt, internalLinks };
}
