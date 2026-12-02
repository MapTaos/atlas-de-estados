'use strict';

const $ = id => document.getElementById(id);
const svg = $('map');
const xmlns = 'http://www.w3.org/2000/svg';
const smallStateLabelRows = {
  '50': 95, '33': 132, '25': 167, '44': 190,
  '09': 212, '34': 236, '10': 258, '24': 282
};
const smallCountries = {
  europe: new Set(['020', '438', '442', '470', '492', '674', '336', '196', '499']),
  asia: new Set(['048', '096', '462', '634', '702']),
  caribbean: new Set(['028', '052', '212', '308', '659', '662', '670', '780'])
};
const calloutGutter = 210;
const maps = {
  usa: {name: 'Estados Unidos', unit: 'estados', areas: states,
    image: 'terrain-continental.webp', width: 975, height: 620},
  africa: {name: 'África', unit: 'países', areas: africaCountries,
    image: 'terrain-africa.webp', width: 900, height: 760},
  ...worldMaps
};
const smallIslands = new Set(['132', '174', '480', '678', '690']);
const paths = new Map();
const names = new Map();
const main = document.querySelector('main');

let mode = 'menu';
let mapId = null;
let choosingZoom = false;
let lensView = null;
let mapType = document.querySelector('input[name="map-type"]:checked').value;
let queue = [];
let completed = new Set();
let missed = new Set();
let errors = 0;
let started = 0;
let stopped = 0;
let lock = false;
let transition;
let flash;
let wrongAnswer;

function loadMap(id) {
  mapId = id;
  const map = maps[id];
  paths.clear();
  names.clear();
  for (const layer of ['shapes', 'labels', 'callout-lines']) $(layer).replaceChildren();

  $('world-image-source').href = id === 'caribbean'
    ? 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/'
    : 'https://science.nasa.gov/resource/blue-marble/';
  const terrain = $('terrain');
  terrain.setAttribute('href', map.image);
  terrain.setAttribute('width', map.width);
  terrain.setAttribute('height', map.height);
  svg.setAttribute('aria-label', 'Mapa de ' + map.name);
  const clip = $('map-clip-rect');
  clip.setAttribute('width', map.width);
  clip.setAttribute('height', map.height);
  $('progress').max = map.areas.length;

  const calloutRows = new Map(map.areas
    .filter(([id, , , , , small]) => mapId !== 'usa' &&
      (small || smallCountries[mapId]?.has(id) || (mapId === 'africa' && smallIslands.has(id))))
    .sort((a, b) => a[4] - b[4])
    .map(([id], index, entries) => [id, Math.round((index + 1) * map.height / (entries.length + 1))]));
  for (const [id, name, geometry, x, y, smallTarget] of map.areas) {
    const shape = document.createElementNS(xmlns, 'path');
    shape.setAttribute('d', geometry);
    shape.setAttribute('fill-rule', 'evenodd');
    names.set(id, name);
    shape.setAttribute('class', smallTarget || (mapId === 'africa' && smallIslands.has(id)) ? 'state island-target' : 'state');
    shape.addEventListener('click', event => {
      if (mode === 'review') {
        $('feedback').textContent = name;
        return;
      }
      const point = new DOMPoint(event.clientX, event.clientY);
      const position = point.matrixTransform(svg.getScreenCTM().inverse());
      answer(id, position);
    });
    shape.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (mode === 'review') $('feedback').textContent = name;
        else answer(id, {x, y});
      }
    });
    $('shapes').append(shape);
    paths.set(id, shape);

    const label = document.createElementNS(xmlns, 'text');
    const labelRow = mapId === 'usa' ? smallStateLabelRows[id] : calloutRows.get(id);
    const labelX = map.width + 12;
    label.setAttribute('x', labelRow === undefined ? x : labelX);
    label.setAttribute('y', labelRow ?? y);
    label.setAttribute('class', labelRow === undefined ? 'maplabel' : 'maplabel callout');
    label.textContent = name;
    $('labels').append(label);

    if (labelRow !== undefined) {
      const arrow = document.createElementNS(xmlns, 'line');
      arrow.setAttribute('x1', labelX - 5);
      arrow.setAttribute('y1', labelRow);
      arrow.setAttribute('x2', x);
      arrow.setAttribute('y2', y);
      arrow.setAttribute('class', 'state-callout-line');
      arrow.setAttribute('marker-end', 'url(#state-arrow)');
      $('callout-lines').append(arrow);
    }
  }
}

function show(next) {
  if (mode !== next) history.pushState({atlas: true, mode: next, mapId}, '');
  mode = next;
  render();
}

history.replaceState({atlas: true, mode: 'menu'}, '');
window.addEventListener('popstate', event => {
  clearTimeout(transition);
  flash = null;
  wrongAnswer = null;
  lock = false;
  resetZoom();
  const requested = event.state?.mode;
  mode = requested === 'play' ? 'setup' : requested ?? 'menu';
  const nextId = event.state?.mapId;
  if (nextId && nextId !== mapId) loadMap(nextId);
  render();
});

function start() {
  clearTimeout(transition);
  choosingZoom = false;
  queue = [...names.keys()];
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  completed = new Set();
  missed = new Set();
  errors = 0;
  flash = null;
  wrongAnswer = null;
  started = Date.now();
  stopped = 0;
  lock = false;
  show('play');
  render();
}

function answer(id, position) {
  if (mode !== 'play' || lock || choosingZoom) return;
  lock = true;
  const target = queue.shift();
  const correct = id === target;
  if (correct) {
    completed.add(id);
    missed.delete(id);
  } else {
    errors++;
    if (!completed.has(id)) missed.add(id);
    queue.push(target);
  }
  wrongAnswer = correct ? null : {name: names.get(id), position};
  flash = {target, correct, position};
  if (!queue.length) {
    stopped = Date.now();
    mode = 'finished';
  }
  render();
  transition = setTimeout(() => {
    flash = null;
    lock = false;
    render();
  }, 520);
}

function updateClock() {
  const elapsed = started ? Math.floor(((stopped || Date.now()) - started) / 1000) : 0;
  $('clock').textContent = [Math.floor(elapsed / 60), elapsed % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

const wrongLabel = $('wrong-answer-label');
const mapWrap = wrongLabel.parentElement;

function renderWrongAnswer() {
  wrongLabel.hidden = true;
  if (mode !== 'play' || !wrongAnswer) return;

  const {name, position} = wrongAnswer;
  const box = svg.viewBox.baseVal;
  if (position.x < box.x || position.x > box.x + box.width ||
      position.y < box.y || position.y > box.y + box.height) return;

  const matrix = svg.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(position.x, position.y).matrixTransform(matrix);
  const bounds = mapWrap.getBoundingClientRect();
  const x = point.x - bounds.left;
  const y = point.y - bounds.top;

  wrongLabel.textContent = name;
  wrongLabel.hidden = false;
  const width = wrongLabel.offsetWidth;
  const height = wrongLabel.offsetHeight;
  const left = Math.max(4, Math.min(x - width / 2, bounds.width - width - 4));
  const top = y >= height + 10 ? y - height - 6 : y + 6;
  wrongLabel.style.left = `${left}px`;
  wrongLabel.style.top = `${Math.max(4, Math.min(top, bounds.height - height - 4))}px`;
}

new ResizeObserver(renderWrongAnswer).observe(mapWrap);

function render() {
  const menu = mode === 'menu';
  const playing = mode === 'play';
  const review = mode === 'review';
  const finished = mode === 'finished';
  main.dataset.mode = mode;
  $('map-menu').hidden = !menu;
  $('board').hidden = menu;
  $('review').hidden = mode !== 'setup';
  $('usa-sources').hidden = menu || mapId !== 'usa';
  $('world-sources').hidden = menu || mapId === 'usa';
  if (menu) return;

  const map = maps[mapId];
  const totalStates = map.areas.length;
  $('unit').textContent = map.unit;
  svg.classList.toggle('with-borders', review || mapType === 'physical-with-borders');
  $('map-picker').hidden = review;
  const studyGutter = mapId === 'usa' ? 145 : $('callout-lines').childElementCount ? (map.studyGutter ?? calloutGutter) : 0;
  const view = `0 0 ${map.width + (review ? studyGutter : 0)} ${map.height}`;
  svg.setAttribute('viewBox', lensView ?? view);
  renderWrongAnswer();
  svg.classList.toggle('choosing-zoom', choosingZoom);
  const lensButton = $('lens');
  lensButton.title = lensView ? 'Quitar lupa' : choosingZoom ? 'Cancelar lupa' : 'Activar lupa';
  lensButton.setAttribute('aria-pressed', choosingZoom || Boolean(lensView));
  $('lens-hint').hidden = !choosingZoom;
  const marker = $('answer-marker');
  marker.toggleAttribute('hidden', !flash?.position);
  if (flash?.position) {
    marker.setAttribute('cx', flash.position.x);
    marker.setAttribute('cy', flash.position.y);
    marker.setAttribute('fill', flash.correct ? '#9cf2bf' : '#ffaaa0');
  }
  $('back').hidden = false;
  $('back').textContent = mode === 'setup' ? 'Elegir mapa' : 'Volver';
  $('start').hidden = review;
  $('start').textContent = playing || finished ? 'Volver a empezar' : 'Empezar';
  $('start').classList.toggle('primary', !playing);
  $('instruction').textContent = playing ? 'Pulsa en el mapa sobre' : '';
  $('question').textContent = playing
    ? names.get(flash?.target ?? queue[0])
    : finished ? `¡Has localizado los ${totalStates} ${map.unit}!` : review ? 'Mapa con nombres' : map.name;
  $('feedback').hidden = !review;
  $('feedback').textContent = review ? 'Toca una zona para ver su nombre completo.' : '';
  $('total').textContent = (playing || finished ? completed.size : 0) + '/' + totalStates;
  $('ok').textContent = playing || finished ? completed.size : 0;
  $('nok').textContent = playing || finished ? errors : 0;
  $('progress').value = playing || finished ? completed.size : 0;
  svg.classList.toggle('play', playing);
  $('study-labels').style.display = review ? '' : 'none';

  for (const [id, shape] of paths) {
    shape.classList.toggle('correct', (playing || finished) && completed.has(id));
    shape.classList.toggle('incorrect', (playing || finished) && missed.has(id));
    if (playing || review) {
      shape.setAttribute('role', 'button');
      shape.setAttribute('tabindex', '0');
      shape.setAttribute('aria-label', review ? names.get(id) : 'Elegir esta zona del mapa');
    } else {
      shape.removeAttribute('role');
      shape.removeAttribute('tabindex');
      shape.removeAttribute('aria-label');
    }
  }
  updateClock();
  if (mode === 'setup' || review) $('clock').textContent = '00:00';
  for (const shape of paths.values()) shape.style.pointerEvents = lock && playing ? 'none' : '';
}

for (const [id, map] of Object.entries(maps)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'map-card';
  button.dataset.map = id;
  const image = document.createElement('img');
  image.src = map.image;
  image.alt = '';
  image.loading = 'lazy';
  const name = document.createElement('span');
  name.className = 'card-name';
  name.textContent = map.name;
  const count = document.createElement('small');
  count.textContent = `${map.areas.length} ${map.unit}`;
  name.append(count);
  button.append(image, name);
  $('map-choices').append(button);
}

$('map-menu').addEventListener('click', event => {
  const button = event.target.closest('button[data-map]');
  if (!button) return;
  loadMap(button.dataset.map);
  resetZoom();
  show('setup');
});

$('map-picker').addEventListener('change', event => {
  mapType = event.target.value;
  render();
});
function resetZoom() {
  choosingZoom = false;
  lensView = null;
}

$('lens').addEventListener('click', () => {
  if (lensView || choosingZoom) {
    resetZoom();
  } else {
    resetZoom();
    choosingZoom = true;
  }
  render();
});

svg.addEventListener('click', event => {
  if (!choosingZoom) return;
  event.stopPropagation();
  const point = new DOMPoint(event.clientX, event.clientY)
    .matrixTransform(svg.getScreenCTM().inverse());
  const box = svg.viewBox.baseVal;
  if (point.x < box.x || point.x > box.x + box.width ||
      point.y < box.y || point.y > box.y + box.height) return;

  const width = box.width / 2.8;
  const height = box.height / 2.8;
  const x = Math.max(box.x, Math.min(point.x - width / 2, box.x + box.width - width));
  const y = Math.max(box.y, Math.min(point.y - height / 2, box.y + box.height - height));
  lensView = `${x} ${y} ${width} ${height}`;
  choosingZoom = false;
  render();
}, {capture: true});
$('review').addEventListener('click', () => show('review'));
$('start').addEventListener('click', start);
$('back').addEventListener('click', () => history.back());
setInterval(() => {
  if (mode === 'play') updateClock();
}, 250);
render();
