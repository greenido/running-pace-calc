//
// DOM wiring for the pace calculator. All the arithmetic lives in pace.js,
// and every user-facing string lives in i18n.js.
//
// @Author: Ido
// @date: April 2019
//

import {
  parseClock,
  formatClock,
  formatPace,
  paceFromTime,
  timeFromPace,
  splits,
  convertPace,
  toSliderParts,
  matchPreset,
  KM_PER_MILE,
} from './pace.js';

import {
  gelTimes,
  gelsPerSplit,
  adjustedTime,
  fahrenheitToCelsius,
  METERS_PER_FOOT,
} from './raceday.js';

import {
  RACE_DISTANCES,
  METERS_PER_MILE,
  predictAll,
  vdot,
  trainingPaces,
  perKmToPerMile,
} from './predict.js';

import {
  t,
  getLang,
  isRtl,
  defaultUnit,
  detectLang,
  readStoredLang,
  applyLanguage,
  initLangSwitch,
} from './i18n.js';

const el = (id) => document.getElementById(id);

let lastMode = null;
let lastUnit = null;

// The hours slider's ceiling. 72h covers 100-mile cutoffs and most 200 km
// races; anything longer is pinned here and flagged rather than shown wrong.
const MAX_HOURS = 72;

// Set when a computed time had to be pinned to the top of the sliders, and
// cleared as soon as the runner moves a slider themselves.
let clamped = false;

// Once someone picks a unit (or a shared link carries one), switching
// language must not override it. Until then Hebrew means kilometres.
let unitChosen = false;
let predictUnitChosen = false;

function init() {
  const params = new URLSearchParams(location.search);
  applyLanguage(startingLang(params));
  restoreFromUrl(params);
  refreshLanguage();

  const form = el('paceForm');
  form.addEventListener('input', onFormChange);
  form.addEventListener('change', onFormChange);
  form.addEventListener('click', onStepClick);
  el('splitStrategy').addEventListener('change', render);
  el('splitsPanel').addEventListener('input', (event) => {
    if (event.target.closest('.fuel')) render();
  });
  el('conditionsForm').addEventListener('input', render);
  el('conditionsForm').addEventListener('submit', (event) => event.preventDefault());
  el('shareBtn').addEventListener('click', share);
  el('printBtn').addEventListener('click', () => {
    // A collapsed <details> prints as nothing, and the splits are the whole
    // point of the pace band.
    selectTab('tab-calc');
    el('splitsPanel').open = true;
    window.print();
  });

  initTabs();
  initPredictor();
  restorePredictFromUrl(params);
  initLangSwitch(onLanguageChange);
  registerServiceWorker();
}

function startingLang(params) {
  return detectLang({
    urlLang: params.get('lang'),
    storedLang: readStoredLang(),
    browserLangs: navigator.languages ?? [navigator.language],
  });
}

function onLanguageChange(lang) {
  if (!unitChosen) setUnit(defaultUnit(lang));
  if (!predictUnitChosen) el('predictUnit').value = defaultUnit(lang);
  refreshLanguage();
  renderPredictions();
}

// The strings that are built in JS rather than tagged in the markup.
function refreshLanguage() {
  for (const button of document.querySelectorAll('.step')) {
    const key = Number(button.dataset.step) < 0 ? 'step.dec' : 'step.inc';
    button.setAttribute('aria-label', t(key, { label: t(button.dataset.label) }));
  }
  for (const option of el('splitStrategy').options) {
    option.textContent = strategyLabel(Number(option.value));
  }
  render();
}

function strategyLabel(negativeSplit) {
  const percent = Math.abs(negativeSplit * 100).toFixed(0);
  if (negativeSplit > 0) return t('splits.negative', { percent });
  if (negativeSplit < 0) return t('splits.fade', { percent });
  return t('splits.even');
}

function onFormChange(event) {
  if (event.target === el('timeEntry')) {
    onTimeTyped(event);
    return;
  }
  // Typing a custom distance should select the custom radio for you.
  if (event.target === el('customDistance')) {
    el('dist-custom').checked = true;
  }
  if (event.target.name === 'unit') unitChosen = true;
  if (event.target.classList.contains('slider')) clamped = false;
  render();
  // A slider fires `input` on every pixel of a drag; `change` fires once on
  // release. Only the latter is worth reading out to a screen reader.
  if (event.type === 'change') announce();
}

//
// Typed time. The text is read as it is typed, the same way parseClock reads
// the Predict tab: "3:30" is three and a half minutes, "3:30:00" is the
// marathon. On commit (blur or Enter) the field is rewritten in full, so
// whichever way it was read is visible.
//
function onTimeTyped(event) {
  const field = el('timeEntry');
  const seconds = parseClock(field.value);
  const ok = seconds !== null && seconds > 0;
  // An empty field is someone mid-edit, not a mistake.
  const showError = !ok && field.value.trim() !== '';
  field.setAttribute('aria-invalid', String(showError));
  el('timeEntryError').hidden = !showError;

  if (ok) {
    if (getMode() === 'pace') setPaceSliders(seconds);
    else setSliders(seconds);
  }
  render();

  if (event.type === 'change' && ok) {
    field.value = typedValue();
    announce();
  }
}

// What the sliders currently say, in the form the field expects.
function typedValue() {
  const minutes = Number(el('minuteSlide').value);
  const seconds = Number(el('secondSlide').value);
  if (getMode() === 'pace') return formatPace(minutes * 60 + seconds);
  return formatClock(Number(el('hourSlide').value) * 3600 + minutes * 60 + seconds);
}

//
// The −/+ buttons nudge a slider by one and then behave exactly like a drag,
// so render() stays the single place that reacts to input.
//
function onStepClick(event) {
  const button = event.target.closest('.step');
  if (!button) return;
  const slider = el(button.dataset.target);
  const next = Number(slider.value) + Number(button.dataset.step);
  const clamped = Math.min(Number(slider.max), Math.max(Number(slider.min), next));
  if (clamped === Number(slider.value)) return;
  slider.value = clamped;
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  slider.dispatchEvent(new Event('change', { bubbles: true }));
}

//
// Reading the form
//

function getUnit() {
  return el('unit-km').checked ? 'km' : 'mi';
}

function setUnit(unit) {
  el(unit === 'km' ? 'unit-km' : 'unit-mi').checked = true;
}

function getMode() {
  return el('mode-pace').checked ? 'pace' : 'time';
}

function getDistance() {
  if (el('dist-custom').checked) {
    const custom = Number.parseFloat(el('customDistance').value);
    return Number.isFinite(custom) && custom > 0 ? custom : null;
  }
  for (const radio of document.getElementsByName('distance')) {
    if (radio.checked && radio.value) return Number.parseFloat(radio.value);
  }
  return null;
}

//
// Each preset radio carries both distances as data attributes, so switching
// unit is a relabel rather than a conversion.
//
function syncDistanceOptions() {
  const unit = getUnit();
  for (const radio of document.getElementsByName('distance')) {
    if (!radio.dataset[unit]) continue;
    radio.value = radio.dataset[unit];
    radio.parentElement.querySelector('.distance-label').textContent =
      `${round1(Number(radio.dataset[unit]))} ${unitLabel(unit)}`;
  }
  el('customUnitLabel').textContent = unitLabel(unit);
}

// Presets hold exact distances (26.2188); the chip shows one decimal.
function round1(n) {
  return Math.round(n * 10) / 10;
}

function unitLabel(unit) {
  return t(unit === 'km' ? 'unit.short.km' : 'unit.short.mi');
}

//
// Rendering
//

function render() {
  const mode = getMode();
  if (lastMode && mode !== lastMode) carryOver(lastMode, mode);
  lastMode = mode;

  // In pace mode the sliders hold a pace, which means something different in
  // the other unit: 8:00/mi is not 8:00/km. Convert so the speed stays put.
  // (In time mode the sliders hold the finish time, which no unit changes.)
  const currentUnit = getUnit();
  if (lastUnit && currentUnit !== lastUnit && mode === 'pace') {
    convertPaceSliders(lastUnit, currentUnit);
  }
  // The conditions are typed in °F/ft or °C/m to match; convert them too.
  if (lastUnit && currentUnit !== lastUnit) convertConditions(lastUnit, currentUnit);
  lastUnit = currentUnit;

  syncDistanceOptions();

  const distance = getDistance();
  const unit = unitLabel(getUnit());
  const hours = Number(el('hourSlide').value);
  const minutes = Number(el('minuteSlide').value);
  const seconds = Number(el('secondSlide').value);

  el('hourSlideValue').textContent = hours;
  el('minuteSlideValue').textContent = String(minutes).padStart(2, '0');
  el('secondSlideValue').textContent = String(seconds).padStart(2, '0');

  // In pace mode the hours slider is meaningless — a per-mile pace is never
  // measured in hours — so it is hidden and the minutes/seconds are the pace.
  el('hourSliderRow').hidden = mode === 'pace';

  let totalSeconds;
  let paceSeconds;
  if (mode === 'pace') {
    paceSeconds = minutes * 60 + seconds;
    totalSeconds = timeFromPace(paceSeconds, distance);
  } else {
    totalSeconds = hours * 3600 + minutes * 60 + seconds;
    paceSeconds = paceFromTime(totalSeconds, distance);
  }

  el('TimeValue').textContent = formatClock(totalSeconds);
  showPace(paceSeconds, unit);

  el('timeCard').classList.toggle('is-result', mode === 'pace');
  el('paceCard').classList.toggle('is-result', mode === 'time');

  el('clampWarning').hidden = !clamped;
  el('clampWarning').textContent = t('time.clamped', { hours: MAX_HOURS });

  el('timeEntryLabel').textContent = t(mode === 'pace' ? 'entry.pace' : 'entry.time', { unit });
  el('timeEntry').placeholder = mode === 'pace' ? '8:01' : '3:30:00';
  // Never rewrite the field under someone's cursor.
  if (document.activeElement !== el('timeEntry')) {
    el('timeEntry').value = typedValue();
    el('timeEntry').removeAttribute('aria-invalid');
    el('timeEntryError').hidden = true;
  }

  renderSplits(paceSeconds, distance, unit, totalSeconds);
  renderConditions(totalSeconds, distance, unit);
  writeUrl();
}

//
// The result values are deliberately not live regions — they change on every
// pixel of a slider drag. This one is updated only when an input settles.
//
function announce() {
  el('resultAnnouncer').textContent = t('result.announce', {
    time: el('TimeValue').textContent,
    pace: el('PaceValue').textContent,
  });
}

// The unit is set smaller than the number so "10:59 Min/Mi" still fits half a
// phone screen.
function showPace(paceSeconds, unit) {
  const number = document.createElement('span');
  const suffix = document.createElement('span');
  number.className = 'num';
  suffix.className = 'unit';
  number.textContent = formatPace(paceSeconds);
  suffix.textContent = t('pace.unit', { unit });
  el('PaceValue').replaceChildren(number, ' ', suffix);
}

function renderSplits(paceSeconds, distance, unit, totalSeconds) {
  const negativeSplit = Number(el('splitStrategy').value) || 0;
  const rows = splits(paceSeconds, distance, { negativeSplit });
  const body = el('splitsBody');

  el('splitsSummary').textContent = t('splits.summary', { count: rows.length, unit });
  el('splitsCaption').textContent = strategyLabel(negativeSplit);

  const fuel = {
    carbsPerHour: Number(el('carbsPerHour').value),
    gramsPerGel: Number(el('gramsPerGel').value),
  };
  const gels = gelTimes(totalSeconds, fuel);
  const gelCounts = gelsPerSplit(rows, gels);
  el('fuelHint').textContent = gels.length
    ? t('fuel.plan', {
        count: gels.length,
        every: Math.round((fuel.gramsPerGel / fuel.carbsPerHour) * 60),
      })
    : t('fuel.none');

  const perUnitName = t('pace.per', { unit });
  body.replaceChildren(
    ...rows.map((row, i) => {
      const tr = document.createElement('tr');
      tr.append(
        cell(row.partial ? t('splits.finish', { mark: row.mark, unit }) : `${row.mark} ${unit}`),
        cell(formatClock(row.cumulative)),
        cell(`${formatPace(row.pace)} ${perUnitName}`),
        cell(gelLabel(gelCounts[i])),
      );
      return tr;
    }),
  );
}

function gelLabel(count) {
  if (!count) return '';
  return count === 1 ? t('fuel.one') : t('fuel.many', { count });
}

//
// Race-day conditions
//
// Typed in the units the runner is thinking in: °F and feet alongside miles,
// °C and metres alongside kilometres.
//

function unitMeters(unit) {
  return unit === 'km' ? 1000 : KM_PER_MILE * 1000;
}

function readNumber(id) {
  const value = Number.parseFloat(el(id).value);
  return Number.isFinite(value) ? value : null;
}

function renderConditions(totalSeconds, distance, unitText) {
  const unit = getUnit();
  const metric = unit === 'km';
  el('condTempLabel').textContent = t(metric ? 'cond.tempC' : 'cond.tempF');
  el('condGainLabel').textContent = t(metric ? 'cond.gainM' : 'cond.gainFt');
  el('condLossLabel').textContent = t(metric ? 'cond.lossM' : 'cond.lossFt');

  const temp = readNumber('condTemp');
  const gain = readNumber('condGain');
  const loss = readNumber('condLoss');
  const result = el('conditionsResult');

  if (temp === null && gain === null && loss === null) {
    result.textContent = t('cond.empty');
    return;
  }
  if (!totalSeconds || !distance) {
    result.textContent = '';
    return;
  }

  const toMeters = (n) => (n === null ? 0 : metric ? n : n * METERS_PER_FOOT);
  const adjusted = adjustedTime(totalSeconds, distance * unitMeters(unit), {
    tempC: temp === null ? undefined : metric ? temp : fahrenheitToCelsius(temp),
    gainMeters: toMeters(gain),
    lossMeters: toMeters(loss),
  });
  if (adjusted === null) {
    result.textContent = '';
    return;
  }

  const delta = adjusted - totalSeconds;
  result.textContent = t('cond.result', {
    time: formatClock(adjusted),
    delta: `${delta < 0 ? '−' : '+'}${formatDuration(Math.abs(delta))}`,
    pace: `${formatPace(adjusted / distance)} ${t('pace.per', { unit: unitText })}`,
  });
}

// 11:20 for under an hour, 1:02:03 past it.
function formatDuration(seconds) {
  return seconds < 3600 ? formatPace(seconds) : formatClock(seconds).replace(/^0/, '');
}

function convertConditions(from, to) {
  const toMetric = from === 'mi' && to === 'km';
  const convert = (id, fn) => {
    const value = readNumber(id);
    if (value !== null) el(id).value = String(Math.round(fn(value)));
  };
  convert('condTemp', (v) => (toMetric ? fahrenheitToCelsius(v) : (v * 9) / 5 + 32));
  const length = (v) => (toMetric ? v * METERS_PER_FOOT : v / METERS_PER_FOOT);
  convert('condGain', length);
  convert('condLoss', length);
}

//
// Tabs
//

const TABS = [
  { tab: 'tab-calc', panel: 'panel-calc' },
  { tab: 'tab-predict', panel: 'panel-predict' },
];

function initTabs() {
  for (const { tab } of TABS) {
    el(tab).addEventListener('click', () => selectTab(tab));
    el(tab).addEventListener('keydown', onTabKey);
  }
}

function selectTab(activeId, { focus = true } = {}) {
  for (const { tab, panel } of TABS) {
    const isActive = tab === activeId;
    el(tab).setAttribute('aria-selected', String(isActive));
    el(tab).tabIndex = isActive ? 0 : -1;
    el(panel).hidden = !isActive;
  }
  if (focus) el(activeId).focus();
  writeUrl();
}

function activeTab() {
  return el('tab-predict').getAttribute('aria-selected') === 'true' ? 'predict' : 'calc';
}

// Left/right arrows move between tabs, which is what a tablist is expected
// to do once it has role="tablist" on it. In Hebrew the tabs run right to
// left, so the arrows flip with them.
function onTabKey(event) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  const index = TABS.findIndex(({ tab }) => tab === event.currentTarget.id);
  const forward = (event.key === 'ArrowRight') !== isRtl();
  const step = forward ? 1 : -1;
  selectTab(TABS[(index + step + TABS.length) % TABS.length].tab);
}

//
// Predict & train
//

function initPredictor() {
  el('raceDistance').replaceChildren(
    ...RACE_DISTANCES.map((race) => new Option(raceLabel(race), String(race.meters))),
  );
  el('raceDistance').value = String(
    RACE_DISTANCES.find((race) => race.id === '10k').meters,
  );

  el('predictForm').addEventListener('input', renderPredictions);
  el('predictForm').addEventListener('change', (event) => {
    if (event.target === el('predictUnit')) predictUnitChosen = true;
    renderPredictions();
  });
  renderPredictions();
}

function raceLabel(race) {
  return t(`race.${race.id}`);
}

function renderPredictions() {
  // The <option>s are built here, so they are relabelled here too.
  for (const option of el('raceDistance').options) {
    const race = RACE_DISTANCES.find((r) => String(r.meters) === option.value);
    if (race) option.textContent = raceLabel(race);
  }

  const meters = Number(el('raceDistance').value);
  const seconds = parseClock(el('raceTime').value);
  const unit = el('predictUnit').value;
  writeUrl();

  // An unparseable time should say so rather than silently blanking the page.
  const invalid = seconds === null || seconds <= 0;
  el('predictError').hidden = !invalid;
  if (invalid) {
    el('predictBody').replaceChildren();
    el('trainingBody').replaceChildren();
    el('vdotValue').textContent = '';
    return;
  }

  const perUnit = (secondsPerKm) =>
    unit === 'mi' ? perKmToPerMile(secondsPerKm) : secondsPerKm;
  const perUnitName = t('pace.per', { unit: unitLabel(unit) });
  const unitMeters = unit === 'mi' ? METERS_PER_MILE : 1000;

  el('predictBody').replaceChildren(
    ...predictAll(seconds, meters).map((race) => {
      const tr = document.createElement('tr');
      if (race.isSource) tr.className = 'is-source';
      if (race.isStretch) tr.className = 'is-stretch';
      tr.append(
        cell(
          race.isSource
            ? t('predict.yourRace', { label: raceLabel(race) })
            : race.isStretch
              ? t('predict.stretch', { label: raceLabel(race) })
              : raceLabel(race),
        ),
        cell(formatClock(race.seconds)),
        cell(`${formatPace(race.seconds / (race.meters / unitMeters))} ${perUnitName}`),
      );
      return tr;
    }),
  );

  const vdotValue = vdot(meters, seconds);
  el('vdotValue').textContent = vdotValue ? `— VDOT ${vdotValue.toFixed(1)}` : '';

  el('trainingBody').replaceChildren(
    ...trainingPaces(vdotValue).map((zone) => {
      const tr = document.createElement('tr');
      tr.append(
        cell(t(`zone.${zone.id}`)),
        cell(`${formatPace(perUnit(zone.secondsPerKm))} ${perUnitName}`),
      );
      return tr;
    }),
  );
}

function cell(text) {
  const td = document.createElement('td');
  td.textContent = text;
  return td;
}

//
// Offline support
//

function registerServiceWorker() {
  // Skipped on file:// and inside the packaged extension, where the scheme
  // has no service worker to register against.
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  navigator.serviceWorker.register('sw.js').catch(() => {
    // Offline support is a bonus; the calculator works fine without it.
  });
}

//
// Switching mode keeps the numbers you were looking at, rather than resetting
// the sliders to whatever they happened to be.
//
function carryOver(from, to) {
  const distance = getDistance();
  if (!distance) return;

  if (from === 'time' && to === 'pace') {
    const pace = paceFromTime(
      Number(el('hourSlide').value) * 3600 +
        Number(el('minuteSlide').value) * 60 +
        Number(el('secondSlide').value),
      distance,
    );
    if (pace !== null) setPaceSliders(pace);
    return;
  }

  const total = timeFromPace(Number(el('minuteSlide').value) * 60 + Number(el('secondSlide').value), distance);
  if (total !== null) setSliders(total);
}

function convertPaceSliders(from, to) {
  const pace = Number(el('minuteSlide').value) * 60 + Number(el('secondSlide').value);
  const converted = convertPace(pace, from, to);
  if (converted !== null) setPaceSliders(converted);
}

//
// Sliders top out at MAX_HOURS / 59m / 59s. A time past that is pinned to the
// top and `clamped` is raised so render() can say so.
//
function setSliders(totalSeconds) {
  const parts = toSliderParts(totalSeconds, MAX_HOURS);
  if (!parts) return;
  el('hourSlide').value = parts.hours;
  el('minuteSlide').value = parts.minutes;
  el('secondSlide').value = parts.seconds;
  clamped = parts.clamped;
}

// A pace has no hours slider, so anything at or past 60:00 per unit pins.
function setPaceSliders(paceSeconds) {
  const parts = toSliderParts(paceSeconds, 0);
  if (!parts) return;
  el('hourSlide').value = 0;
  el('minuteSlide').value = parts.minutes;
  el('secondSlide').value = parts.seconds;
  clamped = parts.clamped;
}

//
// Shareable URL state
//

//
// The sliders hold whichever value is the input — the pace in pace mode, the
// finish time otherwise — so the link is read straight off them. The Predict
// tab's inputs ride along only when that tab is open, which keeps the
// everyday link short.
//
function writeUrl() {
  const mode = getMode();
  const params = new URLSearchParams({
    u: getUnit(),
    mode,
    d: String(getDistance() ?? ''),
    t: typedValue(),
    lang: getLang(),
  });
  if (activeTab() === 'predict') {
    const race = RACE_DISTANCES.find((r) => String(r.meters) === el('raceDistance').value);
    params.set('tab', 'predict');
    if (race) params.set('race', race.id);
    params.set('rt', el('raceTime').value.trim());
    params.set('pu', el('predictUnit').value);
  }
  history.replaceState(null, '', `?${params}`);
}

function restorePredictFromUrl(params) {
  const race = RACE_DISTANCES.find((r) => r.id === params.get('race'));
  if (race) el('raceDistance').value = String(race.meters);
  if (params.has('rt')) el('raceTime').value = params.get('rt');
  const unit = params.get('pu');
  if (unit === 'km' || unit === 'mi') {
    el('predictUnit').value = unit;
    predictUnitChosen = true;
  }
  renderPredictions();
  if (params.get('tab') === 'predict') selectTab('tab-predict', { focus: false });
}

function restoreFromUrl(params) {
  const urlUnit = params.get('u');
  if (urlUnit === 'km' || urlUnit === 'mi') {
    setUnit(urlUnit);
    unitChosen = true;
  } else {
    setUnit(defaultUnit());
  }
  el('predictUnit').value = defaultUnit();

  if (params.get('mode') === 'pace') el('mode-pace').checked = true;
  syncDistanceOptions();

  const distance = Number.parseFloat(params.get('d'));
  if (Number.isFinite(distance) && distance > 0) selectDistance(distance);

  const seconds = parseClock(params.get('t') ?? '');
  if (seconds !== null) {
    if (params.get('mode') === 'pace') setPaceSliders(seconds);
    else setSliders(seconds);
  }
}

function selectDistance(distance) {
  const radios = [...document.getElementsByName('distance')].filter((radio) => radio.value);
  const preset = matchPreset(distance, radios.map((radio) => Number.parseFloat(radio.value)));
  const radio = radios.find((r) => Number.parseFloat(r.value) === preset);
  if (radio) {
    radio.checked = true;
    return;
  }
  el('dist-custom').checked = true;
  el('customDistance').value = distance;
}

//
// On phones the system share sheet is what people expect; everywhere else the
// link goes to the clipboard.
//
async function share() {
  const button = el('shareBtn');
  if (navigator.share) {
    try {
      await navigator.share({ title: document.title, url: location.href });
      return;
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(location.href);
    button.textContent = t('btn.shared');
  } catch {
    button.textContent = t('btn.shareFailed');
  }
  setTimeout(() => {
    button.textContent = t('btn.share');
  }, 2000);
}

//
// Entry point lives at the bottom so every const above it is initialised by
// the time init() runs — a call at the top hits the temporal dead zone.
//
// marathon-food.html has no calculator markup, only the language switch.
//
if (el('paceForm')) {
  init();
} else {
  applyLanguage(startingLang(new URLSearchParams(location.search)));
  initLangSwitch();
}
