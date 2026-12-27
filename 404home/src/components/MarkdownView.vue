<template>
  <div class="md-body" v-html="html"></div>
</template>

<script>
import 'katex/dist/katex.min.css'
import { renderMarkdown } from '@/utils/markdownRender'

export default {
  name: 'MarkdownView',
  props: {
    content: { type: String, default: '' }
  },
  computed: {
    html() {
      return renderMarkdown(this.content)
    }
  }
}
</script>

<style>
.md-body {
  font-size: 0.95rem;
  line-height: 1.7;
  color: var(--ink);
  word-break: break-word;
  overflow-wrap: anywhere;
}
.md-body > :first-child {
  margin-top: 0;
}
.md-body > :last-child {
  margin-bottom: 0;
}
.md-body p {
  margin: 0.5em 0;
  white-space: normal;
}
.md-body h1,
.md-body h2,
.md-body h3,
.md-body h4 {
  margin: 0.9em 0 0.4em;
  line-height: 1.35;
  font-weight: 700;
}
.md-body h1 {
  font-size: 1.2rem;
}
.md-body h2 {
  font-size: 1.08rem;
}
.md-body h3 {
  font-size: 1rem;
}
.md-body h4 {
  font-size: 0.95rem;
}
.md-body ul,
.md-body ol {
  margin: 0.45em 0;
  padding-left: 1.4em;
}
.md-body li {
  margin: 0.22em 0;
}
.md-body li > p {
  margin: 0.2em 0;
}
.md-body a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
  word-break: break-all;
}
.md-body strong {
  font-weight: 700;
}
.md-body blockquote {
  margin: 0.6em 0;
  padding: 4px 12px;
  border-left: 3px solid var(--line);
  color: var(--ink-soft);
}
.md-body hr {
  margin: 1em 0;
  border: 0;
  border-top: 1px solid var(--line);
}
.md-body code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--accent-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.86em;
}
.md-body pre {
  margin: 0.6em 0;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--ink) 6%, var(--bg-elevated));
  overflow-x: auto;
  line-height: 1.55;
}
.md-body pre code {
  padding: 0;
  background: transparent;
  font-size: 0.84em;
  white-space: pre;
}
.md-body table {
  display: block;
  width: max-content;
  max-width: 100%;
  margin: 0.6em 0;
  border-collapse: collapse;
  overflow-x: auto;
  font-size: 0.88rem;
}
.md-body th,
.md-body td {
  padding: 6px 10px;
  border: 1px solid var(--line);
  text-align: left;
}
.md-body th {
  background: var(--accent-soft);
  font-weight: 600;
}
.md-body .katex {
  font-size: 1.04em;
}
.md-body .katex-display {
  margin: 0.6em 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px 0;
}
.md-body .katex-error {
  color: inherit;
}
</style>
