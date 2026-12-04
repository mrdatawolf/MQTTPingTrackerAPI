import readme from '../../README.md?raw';
import { renderMarkdown, repoLinks } from './markdown.js';

// The "Help" dialog: the repo's README.md, bundled at build time so it also
// works offline. DOM wiring only; the rendering is in markdown.js.

const REPO = 'https://github.com/mrdatawolf/MQTTPingTrackerAPI/blob/master/';

export function setupHelp({ open, dialog, close, body }) {
  let rendered = false;

  open.addEventListener('click', () => {
    if (!rendered) {
      // The dialog has its own "Help" title, so skip the README's H1.
      body.innerHTML = renderMarkdown(readme.replace(/^# .*\n/, ''), { resolveLink: repoLinks(REPO) });
      rendered = true;
    }
    dialog.showModal();
    body.scrollTop = 0;
  });
  close.addEventListener('click', () => dialog.close());
  // A tap on the backdrop (outside the panel) closes it too.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}
