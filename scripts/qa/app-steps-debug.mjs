// Minimal CDP smoke test: shows which document the attached window holds.
export default async function steps(run, { delay }) {
  const out = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    out.push(
      await run(`
        return {
          href: String(location.href),
          ready: document.readyState,
          title: document.title,
          head: String(document.documentElement.outerHTML).slice(0, 180),
        };
      `),
    );
    await delay(2000);
  }
  return out;
}
