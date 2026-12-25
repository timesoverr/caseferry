import { analyze, failed, markdown, project } from '../src/index.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const paths = {
  open: 'M4 6h6l2 3h9v11H3V6h1M12 17v-6m-3 3 3-3 3 3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  help: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18M9.5 9a2.5 2.5 0 1 1 4 2l-1.5 1v1m0 3h.01',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  plus: 'M12 4v16M4 12h16',
  close: 'M6 6l12 12M18 6 6 18',
  down: 'M6 9l6 6 6-6',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
  reset: 'M4 4v6h6M4 10a8 8 0 1 1 .8 6',
  flag: 'M12 3 2 20h20zM12 9v4m0 3v.2',
  check: 'M4 12l5 5 11-11',
};
const icon = (k, size = 17) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
let zh = navigator.language.startsWith('zh');
const t = (en, cn) => (zh ? cn : en);
const statuses = {
  passed: ['Passed', '通过'],
  failed: ['Failed', '失败'],
  error: ['Error', '错误'],
  skipped: ['Skipped', '跳过'],
  aborted: ['Aborted', '中止'],
  unknown: ['Unknown', '未知'],
};
const badge = (status) => `<span class="badge ${status}">${t(...statuses[status])}</span>`;
const num = (n) => n.toLocaleString(zh ? 'zh-CN' : 'en-US');
const short = (s) => esc(s.length > 180 ? s.slice(0, 180) + '…' : s);
const nameOf = (c) => (c.name.trim() ? short(c.name) : t('(unnamed)', '（无名称）'));
const btn = (act, label, attr = '', cls = 'quiet') =>
  `<button class="${cls}" data-act="${act}" ${attr}>${label}</button>`;
const ctl = (act, symbol, label, disabled = false, attr = '') =>
  btn(act, icon(symbol), `title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''} ${attr}`);
const workerUrl = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
let raw,
  r,
  worker,
  demo = true,
  key = 'class',
  tab = 'groups',
  page = 0,
  projection;
let focusedGroup = null,
  chunk = 0;
const PAGE = 25;
const entries = () => raw.sources.map((x) => x.name);

function labels() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  $('privacy').innerHTML = icon('lock', 15) + t('Processed locally', '仅在本机处理');
  $('lang').textContent = t('中文', 'English');
  $('help').innerHTML = icon('help') + t('Guide', '使用指南');
  $('heading').textContent = t('Report preflight', '测试报告检查');
  $('export').innerHTML = icon('download') + t('Export', '导出');
  $('import').innerHTML = icon('plus') + t('Open XML', '打开 XML');
  $('foot').textContent = t(
    'Drop JUnit XML files anywhere to replace this run.',
    '把 JUnit XML 文件拖到页面上即可替换本次报告。',
  );
  $('searchicon').innerHTML = icon('search', 16);
  $('search').placeholder = t('Filter results…', '筛选结果…');
  $('search').setAttribute('aria-label', $('search').placeholder);
  document.querySelector('.drop').textContent = t('Drop to inspect XML', '松开鼠标检查 XML');
}
function notice(message, error = false) {
  $('notice').textContent = message;
  $('notice').className = error ? 'errorMsg' : '';
}
function openFiles(files, sample = false) {
  if (!files.length) return;
  if (worker) worker.terminate();
  notice(t('Reading files locally…', '正在本地读取…'));
  $('export').disabled = true;
  worker = new Worker(workerUrl);
  const stop = () => {
    worker.terminate();
    worker = null;
    $('export').disabled = !raw;
  };
  const problem = (msg) => {
    stop();
    notice(msg + (raw ? t(' Previous results remain below.', ' 下方保留上次的检查结果。') : ''), true);
  };
  worker.onerror = () => problem(t('Could not load the XML worker.', '无法加载 XML 解析器。'));
  worker.onmessage = ({ data }) => {
    if (data.error) {
      problem(t('Could not import. ', '导入失败。') + data.error);
      return;
    }
    stop();
    raw = data.report;
    demo = sample;
    key = 'class';
    $('export').disabled = false;
    notice('');
    refresh();
  };
  worker.postMessage(files);
}

function refresh() {
  r = analyze(raw, key);
  projection = null;
  tab = r.groups.length ? 'groups' : r.warnings.length ? 'warnings' : 'cases';
  page = 0;
  $('search').value = '';
  render();
}
function render() {
  labels();
  if (!r) return;
  const s = r.summary;
  $('sample').textContent = demo ? t('Sample data', '示例数据') : t('Local files', '本地文件');
  $('metrics').innerHTML = `<h2 id="overview">${t('Failures at risk', '可能漏报的失败记录')}</h2>
   <div class="big ${s.hidden ? 'risk' : ''}">${num(s.hidden)}<span> / ${num(s.failures)}</span></div>
   <p>${
     s.hidden
       ? t(
           `${num(s.masked)} duplicate groups start with a non-failing result and contain a later failure.`,
           `有 ${num(s.masked)} 组重名用例的第一条没有报错，后面却有失败。`,
         )
       : t(
           'No failures follow an earlier result with the same key.',
           '同名用例中没有排在首条之后的失败记录。',
         )
   }</p>
   <div class="stats">${[
     [s.total, t('Records', '原始记录')],
     [s.groups, t('Duplicate groups', '重名组')],
     [s.aborted, t('Aborted', '中止')],
     [s.retries, t('Retry markers', '重试标记')],
   ]
     .map(([n, v]) => `<div><b>${num(n)}</b>${v}</div>`)
     .join('')}</div>`;
  $('chart').innerHTML =
    `<div class="chartTop"><h2>${t('Merge simulation', '合并模拟')}</h2><span>${t('First result wins', '仅保留首条')}</span></div>${chart(s)}`;
  $('settings').innerHTML = `<div class="settingHead">
      <h2>${t('File order', '文件顺序')} <small>${raw.sources.length}</small></h2>
      <button class="quiet reset" data-act="reset">${icon('reset', 15)}${t('Reload sample', '重载示例')}</button>
      <div class="grow"></div><label for="rule">${t('Match by', '匹配规则')}</label>
      <select id="rule"><option value="class">classname + name</option><option value="name">${t('name only', '仅 name')}</option></select></div>
    <div class="files">${raw.sources
      .map(
        (f, i) => `<div class="file" data-index="${i}">
    <span class="idx">${String(i + 1).padStart(2, '0')}</span><span class="filename" title="${esc(f.name)}">${esc(f.name)}</span>
    <span class="fileN">${num(f.count)}</span>
    ${ctl('prev', 'left', t('Move earlier', '前移'), i === 0)}
    ${ctl('next', 'right', t('Move later', '后移'), i === raw.sources.length - 1)}</div>`,
      )
      .join('')}</div>
    ${s.sensitive ? `<div class="orderTip">${icon('reset', 14)} ${t(`File order can change the visible outcome in ${s.sensitive} groups. Open a group to try it.`, `有 ${s.sensitive} 组用例会因文件顺序不同而改变显示的成败结果。点开重名组即可验证。`)}</div>` : ''}`;
  $('rule').value = key;
  $('rule').onchange = () => {
    key = $('rule').value;
    refresh();
    $('rule').focus();
  };
  results();
}

function chart(s) {
  const segments = [
    [s.total - s.ignored, '#315cdb', '#b6caff', t('Kept', '保留记录')],
    [s.ignored - s.hidden, '#8490a6', '#d9dfe9', t('Other ignored', '忽略的其他记录')],
    [s.hidden, '#db4c28', '#ffc2ae', t('Failures at risk', '可能漏报的失败')],
  ];
  let y = 30;
  const lines = segments
    .map(([n, color, fill, label], i) => {
      const center = [38, 98, 158][i],
        h = s.total ? (n / s.total) * 136 : 0;
      const x = 102,
        b = 328,
        endH = h * 0.43;
      const top = center - endH / 2;
      const d = `M${x} ${y} C210 ${y} 230 ${top} ${b} ${top} v${endH} C230 ${top + endH} 210 ${y + h} ${x} ${y + h}Z`;
      const path = `<path d="${d}" fill="${fill}"/><rect x="${x - 6}" y="${y}" width="7" height="${h}" fill="${color}"/>
    <rect x="${b}" y="${center - Math.max(6, endH) / 2}" width="7" height="${Math.max(6, endH)}" rx="2" fill="${color}"/>
    <text x="367" y="${center + 5}">${label}</text><text x="546" text-anchor="end" y="${center + 6}" style="font-weight:700;font-size:19px;fill:${i === 2 && n ? color : '#172335'}">${num(n)}</text>`;
      y += h;
      return path;
    })
    .join('');
  const aria = segments.map(([n, , , label]) => label + ' ' + n).join(' / ');
  return `<svg viewBox="0 0 552 196" role="img" aria-label="${aria}">
   <path d="M367 67H546M367 130H546" stroke="#e3e8f0"/>
   <text x="2" y="94" style="font-size:22px;font-weight:700;fill:#172335">${num(s.total)}</text>
   <text x="2" y="117">${t('Input', '合计')}</text>${lines}</svg>`;
}
function results() {
  const attention = new Set(r.groups.flatMap((g) => g.indices.slice(1).filter((i) => failed(r.cases[i]))));
  const inspect = r.cases
    .map((c, i) => i)
    .filter((i) => attention.has(i) || ['aborted', 'unknown'].includes(r.cases[i].status));
  const views = {
    groups: [t('Duplicates', '重名组'), r.groups.length],
    inspect: [t('At risk', '需要检查'), inspect.length],
    cases: [t('All records', '全部记录'), r.cases.length],
    warnings: [t('Warnings', '格式警告'), r.warnings.length],
  };
  $('tabs').innerHTML = Object.entries(views)
    .map(([k, [label, count]]) =>
      btn(
        'tab',
        `${label}<small>${num(count)}</small>`,
        `data-key="${k}" aria-pressed="${k === tab}"`,
        'tab',
      ),
    )
    .join('');
  const q = $('search').value.toLowerCase().trim();
  const match = (c) =>
    [c.source, c.suite, c.file, c.name, c.classname, c.status, c.message, c.code].some((v) =>
      v?.toLowerCase().includes(q),
    );
  let items =
    tab === 'groups'
      ? r.groups.map((g, i) => i)
      : tab === 'warnings'
        ? r.warnings.map((w, i) => i)
        : tab === 'inspect'
          ? inspect
          : r.cases.map((c, i) => i);
  if (q)
    items = items.filter((i) =>
      tab === 'groups'
        ? r.groups[i].indices.some((j) => match(r.cases[j]))
        : match(tab === 'warnings' ? r.warnings[i] : r.cases[i]),
    );
  const section = items.slice(page * PAGE, (page + 1) * PAGE);
  $('rows').innerHTML =
    section
      .map((i) => {
        if (tab === 'warnings') {
          const w = r.warnings[i];
          return `<div class="warning">${icon('flag')}<div><b>${esc(w.code)}</b> · ${short(w.source)}:${w.line}<p>${esc(w.message)}</p></div></div>`;
        }
        if (tab === 'groups') {
          const { indices, hidden } = r.groups[i];
          const first = r.cases[indices[0]];
          const outcomes = indices
            .slice(0, 3)
            .map((n) => badge(r.cases[n].status))
            .join(icon('arrow', 13));
          return `<button class="record" data-act="group" data-group="${i}">
        <span class="test"><b>${nameOf(first)}</b><span>${key === 'class' ? short(first.classname) || '—' : t('name only', '仅按名称')} · ${indices.length} ${t('records', '条记录')}</span></span>
        <span class="sequence">${outcomes}${indices.length > 3 ? ' +' + (indices.length - 3) : ''}</span>
        <span class="tail ${hidden ? 'red' : ''}">${hidden ? icon('flag', 15) + num(hidden) + t(' at risk', ' 条可能漏报') : t('No hidden failure', '无漏报失败')}</span>${icon('right', 17)}</button>`;
        }
        const c = r.cases[i];
        return `<div class="record single"><span class="test"><b>${nameOf(c)}</b>
      <span>${short(c.classname) || '—'} · ${short(c.suite)}</span></span>
      <span class="sequence">${badge(c.status)} ${attention.has(i) ? icon('flag', 15) : ''}${c.retries ? ' ↻ ' + c.retries : ''}</span>
      <span class="tail mono">${short(c.source)}:${c.line}</span>
      <span class="mono duration">${c.time === null ? '—' : c.time + 's'}</span></div>`;
      })
      .join('') ||
    `<div class="empty">${icon(q ? 'search' : 'check', 23)}${q ? t('No matching records', '没有匹配的记录') : t('Nothing to show in this view.', '本页没有记录。')}</div>`;
  $('pager').innerHTML =
    items.length > PAGE
      ? ctl('back', 'left', t('Previous page', '上一页'), page === 0) +
        `${page + 1} / ${Math.ceil(items.length / PAGE)}` +
        ctl('more', 'right', t('Next page', '下一页'), (page + 1) * PAGE >= items.length)
      : '';
}

function dialog(title, content) {
  $('modalBody').innerHTML = `<div class="modalTitle"><h2 id="dialogTitle">${title}</h2>
    ${ctl('close', 'close', t('Close', '关闭'))}</div>${content}`;
  if (!$('modal').open) $('modal').showModal();
  $('modal').scrollTop = 0;
}
function groupInfo() {
  const indices = r.groups[focusedGroup].indices;
  const { witness } = r.groups[focusedGroup];
  const flip =
    witness === null
      ? ''
      : btn(
          'flip',
          icon('reset') +
            t('Move first to flip this result', '移至首位，验证结果变化') +
            ' · ' +
            short(r.cases[witness].source),
          '',
          'flip',
        );
  projection ??= project(r);
  const rows = indices
    .slice(chunk * PAGE, (chunk + 1) * PAGE)
    .map((n, j) => {
      const c = r.cases[n],
        kept = chunk === 0 && j === 0;
      return `<div class="trace">
      <div>${badge(c.status)} <strong>${kept ? t('Kept', '模拟保留') : t('Ignored', '模拟忽略')}</strong> <span>${short(c.source)}:${c.line}</span></div>
      <p>${short(c.suite)} · ${short(c.classname) || '—'} · ${c.time === null ? '—' : c.time + 's'}</p>
      <code>${t('Exported name', '副本中的名称')} → ${esc(projection.mapping[n].normalized.name)}</code>
    </div>`;
    })
    .join('');
  dialog(
    nameOf(r.cases[indices[0]]),
    `<p>${t('This simulation keeps the first result. The exported XML keeps every row with a unique name.', '模拟合并只保留首条。导出的 XML 副本会给每条记录一个唯一名称，保留全部记录。')}</p>${flip}${rows}` +
      (indices.length > PAGE
        ? ctl('older', 'left', t('Previous', '上一页'), chunk === 0) +
          ` ${chunk + 1} / ${Math.ceil(indices.length / PAGE)} ` +
          ctl('newer', 'right', t('Next', '下一页'), (chunk + 1) * PAGE >= indices.length)
        : ''),
  );
}
function exportInfo() {
  projection ??= project(r);
  const recheck = new Set(projection.mapping.map((x) => x.normalized.name));
  dialog(
    t('Export results', '导出结果'),
    `<p>${t('The secondary XML flattens suites, removes messages and logs, converts aborted to skipped and unknown to error. Keep the originals.', 'XML 副本会合并为单一套件，移除消息和日志，中止转为跳过，未知转为错误。请保留原始报告。')}</p>
    <div class="confirm">${icon('check')} ${num(recheck.size)} / ${num(r.summary.total)} ${t('unique output names', '个唯一名称')}</div>
    ${[
      ['xml', 'normalized.xml', t('Secondary JUnit report', '独立 JUnit 副本')],
      ['map', 'mapping.json', t('Original → exported records', '原始记录与副本的映射')],
      ['md', 'preflight.md', t('Markdown summary', 'Markdown 摘要')],
      ['json', 'audit.json', t('Full audit metadata', '完整检查数据')],
    ]
      .map(([k, n, title]) =>
        btn(
          'save',
          `<span>${n}<small>${title}</small></span>${icon('download')}`,
          `data-kind="${k}" data-file="${n}"`,
          'save',
        ),
      )
      .join('')}
    <p>${t('Names and paths may be sensitive. Review all files before sharing.', '名称与路径可能包含敏感信息，分享前请检查文件内容。')}</p>`,
  );
}
function help() {
  dialog(
    t('How to read this report', '怎样看这份报告'),
    `<h3>01 · ${t('Import', '导入')}</h3>
    <p>${t('Open or drop up to 256 UTF-8 JUnit XML files. Files stay in memory in this tab. Reload to clear them. Limits: each under 30 MB, total under 100 MB, 100,000 cases.', '打开或拖入最多 256 个 UTF-8 JUnit XML 文件。数据在本标签页内处理，刷新即可清除。单文件小于 30 MB，合计小于 100 MB，最多 10 万条记录。')}</p>
    <h3>02 · ${t('Model a merge', '模拟合并')}</h3>
    <p>${t('Choose how your viewer identifies a test, then use the arrows to match file order. Later records with the same key are counted as ignored. This estimates risk. CI tools vary. The original test command still decides whether tests passed.', '选择识别同一用例的规则，用箭头调整文件顺序。模拟器把相同键的后续记录视作被忽略。不同 CI 的实际合并行为可能有差异。保留测试命令的真实退出状态。')}</p>
    <h3>03 · ${t('Investigate', '核对')}</h3>
    <p>${t('Open a duplicate group for file and line numbers. At risk includes later failures and errors, plus all aborted or unknown outcomes. Retry markers count XML elements, not separate cases.', '点击重名组查看文件和行号。“需要检查”列出后续失败或错误、所有中止与未知记录。重试标记统计 XML 标签，不单独计为测试。')}</p>`,
  );
}
function save({ kind, file }) {
  const body =
    kind === 'xml'
      ? projection.xml
      : kind === 'md'
        ? markdown(r)
        : JSON.stringify(kind === 'map' ? projection.mapping : r, null, 2);
  const url = URL.createObjectURL(new Blob([body], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('import').onclick = () => $('picker').click();
$('picker').onchange = (e) => {
  openFiles([...e.target.files]);
  e.target.value = '';
};
$('export').onclick = exportInfo;
$('lang').onclick = () => {
  zh = !zh;
  render();
};
$('help').onclick = help;
$('search').oninput = () => {
  page = 0;
  results();
};
$('modal').onclick = (e) => {
  if (e.target === $('modal')) $('modal').close();
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'reset') openFiles(EXAMPLES, true);
  if (a === 'close') $('modal').close();
  if (a === 'save') save(b.dataset);
  if (a === 'flip') {
    const c = r.cases[r.groups[focusedGroup].witness];
    const i = entries().indexOf(c.source);
    raw.sources.unshift(...raw.sources.splice(i, 1));
    raw.cases.sort((x, y) => Number(y.source === c.source) - Number(x.source === c.source));
    refresh();
    focusedGroup = r.groups.findIndex((g) => r.cases[g.indices[0]] === c);
    chunk = 0;
    groupInfo();
  }
  if (a === 'tab') {
    tab = b.dataset.key;
    page = 0;
    results();
    document.querySelector('[aria-pressed="true"]').focus();
  }
  if (a === 'group') {
    focusedGroup = Number(b.dataset.group);
    chunk = 0;
    groupInfo();
  }
  if (a === 'older' || a === 'newer') {
    chunk += a === 'older' ? -1 : 1;
    groupInfo();
  }
  if (a === 'more' || a === 'back') {
    page += a === 'more' ? 1 : -1;
    results();
    $('detail').scrollIntoView();
  }
  if (a === 'prev' || a === 'next') {
    const i = Number(b.closest('.file').dataset.index),
      j = i + (a === 'prev' ? -1 : 1);
    [raw.sources[i], raw.sources[j]] = [raw.sources[j], raw.sources[i]];
    const order = new Map(entries().map((n, i) => [n, i]));
    raw.cases.sort((x, y) => order.get(x.source) - order.get(y.source));
    refresh();
    const card = document.querySelector(`.file[data-index="${j}"]`);
    card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    card.querySelector('button:enabled')?.focus();
  }
});
const drop = document.querySelector('.drop');
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!$('modal').open) drop.hidden = false;
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) drop.hidden = true;
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.hidden = true;
  if (!$('modal').open) openFiles([...e.dataTransfer.files]);
});
labels();
openFiles(EXAMPLES, true);
