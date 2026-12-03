/**
 * Pure HTML helper that surfaces newly published CMS blog posts on a bespoke
 * site's own /blog index page (such as Optimal Health's designed journal grid),
 * so posts published by Adonis or in the CMS appear automatically alongside
 * the site's original static articles.
 */

export interface BlogIndexCard {
  href: string;
  title: string;
  excerpt: string;
  eyebrow: string;
  imageUrl: string | null;
  imagePosition?: string | null;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderTileCard(card: BlogIndexCard): string {
  const pos = card.imagePosition && /^[\w\s.%-]+$/.test(card.imagePosition) ? card.imagePosition : "50% 50%";
  const media = card.imageUrl
    ? `<div class="tile__img"><img src="${escHtml(card.imageUrl)}" alt="${escHtml(card.title)}" loading="lazy" style="object-position:${escHtml(pos)}" /></div>`
    : "";
  return [
    `      <a class="tile" href="${escHtml(card.href)}">`,
    media ? `        ${media}` : "",
    `        <p class="tile__n">${escHtml(card.eyebrow)}</p>`,
    `        <h3 class="tile__h">${escHtml(card.title)}</h3>`,
    `        <p class="tile__m">${escHtml(card.excerpt)}</p>`,
    `      </a>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function renderFallbackSection(cards: BlogIndexCard[]): string {
  const items = cards
    .map((c) => {
      const pos = c.imagePosition && /^[\w\s.%-]+$/.test(c.imagePosition) ? c.imagePosition : "50% 50%";
      const media = c.imageUrl
        ? `<div class="cms-card__media"><img src="${escHtml(c.imageUrl)}" alt="${escHtml(c.title)}" loading="lazy" style="object-position:${escHtml(pos)}" /></div>`
        : `<div class="cms-card__media--empty"></div>`;
      return `<li class="cms-card"><a href="${escHtml(c.href)}">${media}<time>${escHtml(c.eyebrow)}</time><h2>${escHtml(c.title)}</h2><p>${escHtml(c.excerpt)}</p></a></li>`;
    })
    .join("");
  return `<section class="cms-shell"><ul class="cms-grid">${items}</ul></section>`;
}

/**
 * Prepends published CMS blog cards into a bespoke `/blog` page's `.grid3`
 * container (matching its native `.tile` card layout) or, if no `.grid3`
 * exists, inserts a `.cms-grid` section before `<footer>`. Skips any card
 * whose `href` is already present in the HTML.
 */
export function injectPublishedBlogCards(html: string, cards: BlogIndexCard[]): string {
  if (!html || cards.length === 0) return html;
  const fresh = cards.filter((c) => c.href && !html.includes(`href="${c.href}"`));
  if (fresh.length === 0) return html;

  const gridMatch = /<div\b[^>]*\bclass="[^"]*\bgrid3\b[^"]*"[^>]*>/i.exec(html);
  if (gridMatch && gridMatch.index != null) {
    const insertAt = gridMatch.index + gridMatch[0].length;
    const tileMarkup = "\n" + fresh.map(renderTileCard).join("\n");
    return html.slice(0, insertAt) + tileMarkup + html.slice(insertAt);
  }

  const fallback = renderFallbackSection(fresh);
  const footerIdx = html.search(/<footer\b/i);
  if (footerIdx >= 0) {
    return html.slice(0, footerIdx) + fallback + "\n" + html.slice(footerIdx);
  }
  return html + "\n" + fallback;
}
