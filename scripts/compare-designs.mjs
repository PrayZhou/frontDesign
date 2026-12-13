#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/cli.mjs';
import { decodePng } from './lib/png.mjs';

function html(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Supply a title, shared material, names and tradeoffs.');
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

async function comparison(file) {
  const data = JSON.parse(await readFile(file,'utf8'));
  if (!Array.isArray(data.pairs) || !data.pairs.length) throw new Error('Supply pairs of local PNG paths.');
  const sizes = new Set();
  const buttons = [], views = [];
  for (const [i,pair] of data.pairs.entries()) {
    const frames = [];
    let size;
    for (const key of ['a','b']) {
      const png = await readFile(path.resolve(path.dirname(file),pair[key]));
      const {width,height} = decodePng(png);
      const next = width+' × '+height;
      if (size && size !== next) throw new Error('Both PNGs in a pair must have the same dimensions.');
      size = next;
      frames.push(`<figure class="${key}"><figcaption><b>${key.toUpperCase()}</b><h2>${html(data[key]?.name)}</h2></figcaption>
        <p>${html(data[key]?.tradeoff)}</p>
        <img width="${width}" height="${height}" alt="${html(data[key].name)} · ${size}" src="data:image/png;base64,${png.toString('base64')}"></figure>`);
    }
    if (sizes.has(size)) throw new Error('Repeated image size '+size);
    sizes.add(size);
    buttons.push(`<button aria-pressed="${i===0}" data-pair="${i}">${size}</button>`);
    views.push(`<section ${i?'hidden':''}>${frames.join('')}</section>`);
  }
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>${html(data.title)}</title>
<style>
*{box-sizing:border-box}
body{margin:auto;max-width:1640px;padding:clamp(18px,4vw,56px);background:#f5f5f1;color:#202823;font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
header,nav,figcaption,[role=group]{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
header,nav{justify-content:space-between}
h1,h2,p,figure{margin:0}
h1{font-size:clamp(22px,3vw,36px);letter-spacing:-.03em}
header span{font:12px/1.5 monospace;color:#52635b;letter-spacing:.1em}
p{font-size:14px;color:#526159;margin-top:6px}
nav{margin:24px 0;padding:16px 0;border-block:1px solid #ced4ce}
button{cursor:pointer;color:inherit;font:inherit;font-size:14px;background:transparent;border:1px solid #bdc8c0;border-radius:8px;padding:9px 14px}
button[aria-pressed=true]{background:#174c40;border-color:#174c40;color:white}
button:focus-visible{outline:3px solid #a14c11;outline-offset:3px}
section:not([hidden]){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(16px,2vw,36px)}
main[data-mode=a] .b,main[data-mode=b] .a{display:none}
main:not([data-mode=both]) section{grid-template-columns:minmax(0,1fr)}
figure{display:grid;grid-template-rows:auto 1fr auto;align-content:start}
figcaption b{font:600 14px/1.5 monospace;background:#dbebe0;color:#174c40;padding:3px 9px;border-radius:6px}
h2{font-size:18px}
img{max-width:100%;height:auto;display:block;margin:16px auto 0;outline:1px solid #d3d9d4;box-shadow:0 8px 28px #26392b0a}
footer{padding-top:24px;color:#526159;font-size:14px}
@media(max-width:740px){section:not([hidden]){grid-template-columns:minmax(0,1fr);gap:28px}}
</style>
<header><h1>${html(data.title)}</h1><span>DESIGN REVIEW &nbsp; / &nbsp; 02</span></header>
<p>共同素材　${html(data.material)}</p>
<nav aria-label="对照方式">
<div role="group" aria-label="截图尺寸">${buttons.join('')}</div>
<div role="group" aria-label="展示方案"><button data-mode="both" aria-pressed="true">两稿对照</button><button data-mode="a" aria-pressed="false">只看 A</button><button data-mode="b" aria-pressed="false">只看 B</button></div>
</nav>
<main data-mode="both">${views.join('')}</main>
<footer>先看到了什么？为了下一步，你愿意保留哪一处，调整哪一处？</footer>
<script>
for (const group of document.querySelectorAll('[role=group]')) {
  group.addEventListener('click',event=>{
    const current=event.target.closest('button');
    if(!current) return;
    for(const button of group.children) button.setAttribute('aria-pressed',String(button===current));
    if (current.dataset.mode) document.querySelector('main').dataset.mode=current.dataset.mode;
    else document.querySelectorAll('section').forEach((node,index)=>node.hidden=index!==Number(current.dataset.pair));
  });
}
</script></html>`;
}

try {
  const options = parseArgs(process.argv.slice(2),{file:{type:'string'},out:{type:'string'},help:{type:'boolean'}});
  if (options.help) console.log('Usage: compare-designs.mjs --file comparison.json --out review.html');
  else {
    if (!options.file || !options.out) throw new Error('Supply --file and a new --out path.');
    await writeFile(options.out, await comparison(options.file), {flag:'wx'});
    console.log('Saved',options.out);
  }
} catch (error) {
  process.stderr.write(error.message+'\n');
  process.exitCode=2;
}
