import { memo, useMemo, type MouseEvent } from 'react';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { copyText } from '../terminal/clipboard';

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

// What agents write is shown, never trusted: HTML in it appears as text, pictures become their description
// (loading one would tell its server what an agent wrote in the address), and only web links are links.
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => (/^<br\s*\/?>$/i.test(text.trim()) ? '<br>' : escape(text)),
    image: ({ href, text }) => `<span class="md-image">Imagem: ${escape(text || href)}</span>`,
    checkbox: ({ checked }) => `<span class="md-check${checked ? ' on' : ''}"></span>`,
    code: ({ text, lang }) =>
      `<div class="code"><div class="code-bar"><span>${escape(/^\S+/.exec(lang ?? '')?.[0] ?? '')}</span><button type="button" class="code-copy">Copiar</button></div><pre><code>${escape(text)}</code></pre></div>`,
  },
});

const purify = DOMPurify(window);
purify.addHook('afterSanitizeAttributes', (el) => {
  if (el.tagName !== 'A') return;
  if (/^(https?:|mailto:)/i.test(el.getAttribute('href') ?? '')) {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noreferrer');
  } else el.removeAttribute('href');
});

export const toHtml = (text: string) => purify.sanitize(markdown.parse(text, { async: false }), { FORBID_TAGS: ['style', 'form', 'input', 'img', 'svg', 'math'], FORBID_ATTR: ['style', 'id', 'name'] });

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => toHtml(text), [text]);
  const onClick = async (e: MouseEvent) => {
    const button = (e.target as HTMLElement).closest('.code-copy');
    if (!button) return;
    const ok = await copyText(button.closest('.code')?.querySelector('code')?.textContent ?? '');
    button.textContent = ok ? 'Copiado' : 'Não consegui copiar';
    window.setTimeout(() => (button.textContent = 'Copiar'), 1200);
  };
  return <div className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
});
