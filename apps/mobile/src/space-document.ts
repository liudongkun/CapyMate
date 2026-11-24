/** The first policy applies before any generated markup is parsed. */
export function spaceDocument(html: string, value: unknown, channel: string) {
  const payload = JSON.stringify({ value, channel }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';"><script>
  (() => {
  const initial = ${payload};
  window.openfuseSpace = {
    state: initial.value,
    save(value) {
      this.state = value;
      parent.postMessage({ type: 'openfuse-space-state', channel: initial.channel, value }, '*');
    }
  };
  })();
  </script></head><body style="margin:0">${html}</body></html>`;
}
