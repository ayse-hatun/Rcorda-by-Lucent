/* ---------- Step 7 visual: Report & Export (self-contained, no imports, theme-neutral) ---------- */
const RX_CSS = `
.rx{--l:rgba(127,127,127,.3);--s:rgba(127,127,127,.09);--xl:#1D6F42;--fl:#E5482D;--ai:#2237D9;display:grid;gap:12px;width:100%;max-width:520px;margin-inline:auto;color:inherit;font-size:.92rem;line-height:1.45}
.rx *{box-sizing:border-box}
.rx-btns{display:flex;flex-wrap:wrap;gap:10px}
.rx-btn{display:inline-flex;align-items:center;gap:8px;padding:.6rem 1rem;border-radius:10px;border:1.5px solid var(--l);background:var(--s);font-weight:500;color:inherit}
.rx-btn svg{width:16px;height:16px;flex:none}
.rx-a{animation:rx-pa 8s infinite}.rx-x{animation:rx-px 8s infinite}
.rx-card{border:1.5px solid var(--l);border-radius:14px;background:var(--s);padding:14px 16px}
.rx-brief{animation:rx-ia 8s infinite}.rx-file{animation:rx-ix 8s infinite}
.rx-k{font:500 .72rem ui-monospace,SFMono-Regular,Menlo,monospace;opacity:.7;margin:0 0 8px;letter-spacing:.04em}
.rx-ln{margin:0 0 4px;clip-path:inset(0 100% 0 0)}
.rx-l1{font-weight:600;font-size:1rem;animation:rx-r1 8s infinite}.rx-l2{animation:rx-r2 8s infinite}.rx-l3{animation:rx-r3 8s infinite}
.rx-fl{color:var(--fl);font-weight:600}
.rx-top{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.rx-badge{display:grid;place-items:center;width:28px;height:28px;border-radius:7px;background:var(--xl);color:#fff;font:700 .78rem system-ui,sans-serif}
.rx-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 .85rem ui-monospace,SFMono-Regular,Menlo,monospace}
.rx-ok{font:500 .72rem ui-monospace,monospace;color:var(--xl);border:1px solid var(--xl);border-radius:99px;padding:.1rem .55rem;animation:rx-ok 8s infinite}
.rx-tabs{display:flex;gap:14px;font-size:.78rem;opacity:.8;margin-bottom:6px;border-bottom:1px solid var(--l)}
.rx-tabs span{padding-bottom:5px}.rx-tabs span:first-child{border-bottom:2px solid var(--xl);margin-bottom:-1px;font-weight:600}
.rx-row{display:grid;grid-template-columns:.8fr 1.3fr .6fr 1fr;gap:6px;padding:5px 6px;border-radius:6px;font:500 .8rem ui-monospace,SFMono-Regular,Menlo,monospace}
.rx-h{opacity:.65;font-size:.7rem}
.rx-r1x{animation:rx-w1 8s infinite}.rx-r2x{animation:rx-w2 8s infinite,rx-bad 8s infinite}.rx-r3x{animation:rx-w3 8s infinite,rx-bad 8s infinite}
.rx-note{margin:0;font-size:.75rem;opacity:.6}
@keyframes rx-pa{0%,9%{transform:none;background:var(--s);border-color:var(--l);color:inherit}11%{transform:scale(.94)}14%,92%{transform:none;background:var(--ai);border-color:var(--ai);color:#fff}97%,100%{transform:none;background:var(--s);border-color:var(--l);color:inherit}}
@keyframes rx-px{0%,49%{transform:none;background:var(--s);border-color:var(--l);color:inherit}51%{transform:scale(.94)}54%,92%{transform:none;background:var(--xl);border-color:var(--xl);color:#fff}97%,100%{transform:none;background:var(--s);border-color:var(--l);color:inherit}}
@keyframes rx-ia{0%,11%{opacity:0;transform:translateY(8px)}16%,92%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}}
@keyframes rx-ix{0%,51%{opacity:0;transform:translateY(8px)}57%,92%{opacity:1;transform:none}97%,100%{opacity:0;transform:none}}
@keyframes rx-r1{0%,15%{clip-path:inset(0 100% 0 0)}27%,99%{clip-path:inset(0 0 0 0)}100%{clip-path:inset(0 100% 0 0)}}
@keyframes rx-r2{0%,27%{clip-path:inset(0 100% 0 0)}36%,99%{clip-path:inset(0 0 0 0)}100%{clip-path:inset(0 100% 0 0)}}
@keyframes rx-r3{0%,36%{clip-path:inset(0 100% 0 0)}46%,99%{clip-path:inset(0 0 0 0)}100%{clip-path:inset(0 100% 0 0)}}
@keyframes rx-w1{0%,57%{opacity:0}62%,99%{opacity:1}100%{opacity:0}}
@keyframes rx-w2{0%,61%{opacity:0}66%,99%{opacity:1}100%{opacity:0}}
@keyframes rx-w3{0%,65%{opacity:0}70%,99%{opacity:1}100%{opacity:0}}
@keyframes rx-bad{0%,70%{color:inherit;background:transparent}74%,99%{color:var(--fl);background:rgba(229,72,45,.1)}100%{color:inherit;background:transparent}}
@keyframes rx-ok{0%,72%{opacity:0;transform:scale(.8)}77%,99%{opacity:1;transform:none}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.rx *{animation:none!important}.rx-ln{clip-path:none}.rx-a{background:var(--ai);border-color:var(--ai);color:#fff}.rx-x{background:var(--xl);border-color:var(--xl);color:#fff}.rx-r2x,.rx-r3x{color:var(--fl);background:rgba(229,72,45,.1)}}
`;

export function ReportExportVisual() {
  return (
    <div
      className="rx"
      role="img"
      aria-label="Animation: one click generates an AI brief of the exception, and one click exports an audit-ready Excel workbook."
    >
      <style>{RX_CSS}</style>
      <div className="rx-btns" aria-hidden="true">
        <span className="rx-btn rx-a">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" /></svg>
          Generate AI report
        </span>
        <span className="rx-btn rx-x">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" /></svg>
          Export to Excel
        </span>
      </div>

      <div className="rx-card rx-brief" aria-hidden="true">
        <p className="rx-k">AI BRIEF · PO-1048</p>
        <p className="rx-ln rx-l1">INV-2291 bills 40 units that GRN-3302 never accepted.</p>
        <p className="rx-ln rx-l2">Exposure: <span className="rx-fl">$496.00</span> across 1 open exception.</p>
        <p className="rx-ln rx-l3">Next: Stores confirms the received count before payment review.</p>
      </div>

      <div className="rx-card rx-file" aria-hidden="true">
        <div className="rx-top">
          <span className="rx-badge">X</span>
          <span className="rx-name">reconciliation-PO-1048.xlsx</span>
          <span className="rx-ok">Ready</span>
        </div>
        <div className="rx-tabs"><span>Summary</span><span>Exceptions</span><span>Evidence</span></div>
        <div className="rx-row rx-h"><span>DOC</span><span>REF</span><span>QTY</span><span>STATUS</span></div>
        <div className="rx-row rx-r1x"><span>PO</span><span>PO-1048</span><span>500</span><span>Matched</span></div>
        <div className="rx-row rx-r2x"><span>GRN</span><span>GRN-3302</span><span>460</span><span>Differs</span></div>
        <div className="rx-row rx-r3x"><span>INV</span><span>INV-2291</span><span>500</span><span>Differs</span></div>
      </div>
      <p className="rx-note" aria-hidden="true">Sample data</p>
    </div>
  );
}
