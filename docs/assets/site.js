// ---------------------------------------------------------------------------
// Section order. To add, remove or reorder sections, edit this list.
// `file` is the Markdown file in content/, `nav` is the label in the top bar.
// ---------------------------------------------------------------------------
const HEADER = 'content/00-header.md';
const SECTIONS = [
  { id: 'problem',     nav: 'Problem',     file: 'content/01-problem.md' },
  { id: 'research',    nav: 'Research',    file: 'content/02-user-research.md' },
  { id: 'sketches',    nav: 'Sketches',    file: 'content/03-sketches.md' },
  { id: 'prototypes',  nav: 'Prototypes',  file: 'content/04-prototypes.md' },
  { id: 'goals',       nav: 'Design Goals', file: 'content/05-design-goals.md' },
  { id: 'demo',        nav: 'Demo',        file: 'content/06-demo-video.md' },
  { id: 'usability',   nav: 'Usability',   file: 'content/07-usability.md' },
];

// ---------------------------------------------------------------------------
// You shouldn't need to edit anything below this line.
// ---------------------------------------------------------------------------

async function load(file) {
  const res = await fetch(file, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.text();
}

function render(md) {
  return marked.parse(md);
}

async function main() {
  const hero = document.getElementById('hero');
  const nav = document.getElementById('nav');
  const content = document.getElementById('content');

  let texts;
  try {
    texts = await Promise.all([HEADER, ...SECTIONS.map(s => s.file)].map(load));
  } catch (err) {
    content.innerHTML = `
      <div class="error">
        <h2>Couldn't load the page content</h2>
        <p>${err.message}</p>
        <p>If you opened <code>index.html</code> by double-clicking it, the browser blocks it
        from reading the section files. Preview it with a local server instead:</p>
        <pre>python -m http.server 8000 -d docs</pre>
        <p>then open <a href="http://localhost:8000">http://localhost:8000</a>.</p>
      </div>`;
    return;
  }

  const [headerMd, ...sectionMds] = texts;
  hero.innerHTML = `<div class="hero-inner">${render(headerMd)}</div>`;

  nav.innerHTML = '<div class="nav-inner">' +
    SECTIONS.map(s => `<a href="#${s.id}">${s.nav}</a>`).join('') + '</div>';

  content.innerHTML = SECTIONS.map((s, i) =>
    `<section id="${s.id}" class="section">${render(sectionMds[i])}</section>`
  ).join('');

  enhanceVideos();
  enhanceImages();
  highlightNav();
  countTodos();

  if (location.hash) {
    document.querySelector(location.hash)?.scrollIntoView();
  }
}

// <div class="video" data-youtube="ID or URL"></div>  -> YouTube player
// <div class="video" data-src="assets/demo.mp4"></div> -> video file
function enhanceVideos() {
  document.querySelectorAll('.video').forEach(el => {
    const yt = (el.dataset.youtube || '').trim();
    const src = (el.dataset.src || '').trim();
    const id = youtubeId(yt);
    if (id) {
      el.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}"
        title="Demo video" allowfullscreen
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"></iframe>`;
    } else if (src) {
      el.innerHTML = `<video src="${src}" controls preload="metadata"></video>`;
    } else {
      el.classList.add('video-empty');
      el.innerHTML = '<span>Demo video goes here.<br>Put the YouTube link in <code>data-youtube</code>.</span>';
    }
  });
}

function youtubeId(value) {
  if (!value || value === 'YOUTUBE_ID') return '';
  if (!value.includes('/')) return value;
  try {
    const url = new URL(value);
    if (url.hostname.includes('youtu.be')) return url.pathname.slice(1);
    if (url.searchParams.get('v')) return url.searchParams.get('v');
    const parts = url.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1];
  } catch {
    return '';
  }
}

// Click any image in a gallery or prototype card to view it full size.
function enhanceImages() {
  const box = document.getElementById('lightbox');
  const big = box.querySelector('img');
  document.querySelectorAll('.gallery img, .compare img, .zoom').forEach(img => {
    img.addEventListener('click', () => {
      big.src = img.src;
      big.alt = img.alt;
      box.hidden = false;
    });
  });
  box.addEventListener('click', () => { box.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') box.hidden = true; });
}

function highlightNav() {
  const links = [...document.querySelectorAll('.nav a')];
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${entry.target.id}`));
    });
  }, { rootMargin: '-40% 0px -55% 0px' });
  document.querySelectorAll('.section').forEach(s => observer.observe(s));
}

// Shows how many placeholder boxes are left, so it's easy to spot unfinished parts.
function countTodos() {
  const n = document.querySelectorAll('.todo').length;
  document.getElementById('todo-count').textContent =
    n ? `${n} placeholder${n === 1 ? '' : 's'} left to fill in` : '';
}

main();
