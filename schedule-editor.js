const weekdayNames = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];

function periodsText(periods, separator = ' · ') {
  return periods.map(([from, to]) => `${formatTime(from)}–${formatTime(to)}`).join(separator) || 'Fechado';
}

function dayDescription(date, rules) {
  const holiday = StudioSchedule.holiday(date);
  const label = holiday || (rules[date] ? 'Horário especial' : 'Expediente');
  return `${label} · ${periodsText(StudioSchedule.forDate(date, rules))}`;
}

function renderOpeningHours() {
  const { rules } = hours;
  $('#openingHours').innerHTML = weekdayOrder.map((day) => {
    const periods = StudioSchedule.weekly(day, rules);
    return `<tr><th scope="row">${weekdayNames[day]}</th>
      <td class="hours-${periods.length ? 'open' : 'closed'}">${periodsText(periods, '<br>')}</td></tr>`;
  }).join('');
  const { min, max } = clientBookingRange();
  const exceptions = Object.keys(rules).filter((key) => key >= min && key <= max && calendarDate(key)).sort();
  $('#specialHours').textContent = ['Fechado em feriados, salvo horários especiais.',
    ...exceptions.map((date) => `${calendarDate(date).toLocaleDateString('pt-BR')} · ${periodsText(rules[date])}`),
  ].join('\n');
}

function scheduleShortcuts(rules) {
  const today = studioClock().date;
  const year = Number(today.slice(0, 4));
  const holidays = [...StudioSchedule.holidays(year).keys(), ...StudioSchedule.holidays(year + 1).keys()];
  const dates = [...new Set([...holidays, ...Object.keys(rules)])]
    .filter((date) => date >= today && calendarDate(date)).sort();
  return dates.map((date) => {
    const label = StudioSchedule.holiday(date) || 'Exceção';
    const special = rules[date] ? ' · ' + periodsText(rules[date]) : '';
    return `<option value="${date}">${calendarDate(date).toLocaleDateString('pt-BR')} · ${label}${special}</option>`;
  }).join('');
}

function openScheduleEditor() {
  const user = state.user;
  if (user?.role !== 'admin') return;
  const { rules, revision } = hours;
  const today = studioClock().date;
  let date = isoDate(state.agendaDate);
  if (date < today) date = today;
  let weekday = calendarDate(date).getDay();
  let mode = 'date';
  let dirty = false;
  let reset = false;

  $('#toast').classList.remove('show');
  openEditor(`<h3>Configurar horários</h3>
    <form class="editor-form" id="scheduleForm">
      <fieldset>
        <div class="schedule-tabs">
          <button type="button" data-mode="date">Por data</button>
          <button type="button" data-mode="week">Por semana</button>
          <button type="button" data-mode="breaks">Pausas diárias</button>
        </div>
        <div class="editor-columns" id="scheduleDateFields">
          <label>Data<input type="date" id="scheduleDate" min="${today}" max="9999-12-31" required></label>
          <label>Feriados e exceções<select id="scheduleQuick">
            <option value="">Ir para uma data</option>${scheduleShortcuts(rules)}</select></label>
        </div>
        <label id="scheduleWeekField">Dia da semana<select id="scheduleWeek">
          ${weekdayOrder.map((day) => `<option value="${day}">${weekdayNames[day]}</option>`).join('')}
        </select></label>
        <p class="editor-feedback" id="scheduleHint"></p>
        <strong id="scheduleHeading"></strong>
        <div id="scheduleRows"></div>
        <div id="scheduleBlocks"></div>
        <div class="schedule-actions">
          <button type="button" class="icon-btn" id="addPeriod"></button>
          <button type="button" class="icon-btn" id="blockPeriod">Bloquear intervalo</button>
          <button type="button" class="icon-btn" id="clearPeriods"></button>
          <button type="button" class="text-link" id="resetPeriods">Restaurar padrão</button>
        </div>
        <p id="schedulePreview" aria-live="polite"></p>
        <p class="editor-feedback">Vale para toda a equipe. Os agendamentos existentes serão mantidos.</p>
        <p class="editor-feedback is-error" id="scheduleError" role="alert" hidden></p>
        ${revision === null ? '<p class="editor-feedback is-error">Para salvar, instale a migração de horários no Supabase e recarregue a página.</p>' : ''}
        <div class="editor-actions">
          <button type="button" class="secondary-btn" data-close-editor>Cancelar</button>
          <button type="submit" class="primary-btn" id="saveHours">Salvar horários</button>
        </div>
      </fieldset>
    </form>`);
  const form = $('#scheduleForm');
  const rows = $('#scheduleRows');
  const blocks = $('#scheduleBlocks');
  const dateField = $('#scheduleDate');
  const weekField = $('#scheduleWeek');
  const key = () => mode === 'date' ? date : mode === 'week' ? String(weekday) : 'pausas';

  function addRow([start, end], target = rows) {
    const row = document.createElement('div');
    row.className = 'schedule-row';
    row.innerHTML = `<label>Das<input type="time" value="${formatTime(start)}" required step="900"></label>
      <label>Até<input type="time" value="${formatTime(end)}" required step="${mode === 'breaks' || target === blocks ? 900 : 60}"></label>
      <button type="button" class="icon-btn" aria-label="Remover período">×</button>`;
    $('button', row).onclick = () => {
      row.remove();
      changed();
      $('#addPeriod').focus();
    };
    target.append(row);
  }

  function showPeriods(periods) {
    rows.replaceChildren();
    blocks.replaceChildren();
    periods.forEach((period) => addRow(period));
  }

  function readPeriods(target) {
    const periods = $$('.schedule-row', target).map((row) =>
      $$('input', row).map((input) => minutesOf(input.value))).sort(([a], [b]) => a - b);
    let last = 0;
    for (const [start, end] of periods) {
      if (!(start < end)) throw new Error('Informe um início e um fim posterior no mesmo dia.');
      if (start % 15 || ((mode === 'breaks' || target === blocks) && end % 15))
        throw new Error('Use múltiplos de 15 minutos para o início dos períodos e para as pausas.');
      if (start < last) throw new Error('Os períodos não podem se sobrepor.');
      last = end;
    }
    return StudioSchedule.merge(periods);
  }

  function draft() {
    const next = { ...rules };
    if (reset) {
      delete next[key()];
      return next;
    }
    const periods = readPeriods(rows);
    const excluded = readPeriods(blocks);
    for (const [start, end] of excluded) {
      if (!periods.some(([from, to]) => start < to && end > from))
        throw new Error('O intervalo bloqueado deve atingir um período de atendimento.');
    }
    next[key()] = StudioSchedule.subtract(periods, excluded);
    return next;
  }

  function error(message) {
    $('#scheduleError').textContent = message;
    $('#scheduleError').hidden = !message;
  }

  function preview() {
    const empty = !rows.childElementCount;
    const pauses = mode === 'breaks';
    if (empty) blocks.replaceChildren();
    $('#blockPeriod').hidden = empty || pauses;
    $('#clearPeriods').hidden = empty;
    $('#clearPeriods').textContent = pauses ? 'Remover pausas' : 'Fechar o dia';
    $('#addPeriod').textContent = pauses ? '+ Adicionar pausa' : empty ? '+ Abrir o dia' : '+ Adicionar período';
    $('#resetPeriods').hidden = rules[key()] === undefined || reset || pauses;
    $('#saveHours').disabled = revision === null || !dirty;
    error('');
    try {
      const next = draft();
      const text = mode === 'date' ? dayDescription(date, next)
        : pauses ? (empty ? 'Sem pausas diárias' : 'Pausas · ' + periodsText(next.pausas))
        : weekdayNames[weekday] + ' · ' + periodsText(StudioSchedule.weekly(weekday, next));
      $('#schedulePreview').textContent = (reset ? 'Padrão · ' : '') + text;
    } catch (e) {
      $('#schedulePreview').textContent = '';
      $('#saveHours').disabled = true;
      error(e.message);
    }
  }

  function changed() {
    dirty = true;
    reset = false;
    preview();
  }

  function load(useDefault = false) {
    reset = useDefault;
    dirty = useDefault;
    const source = { ...rules };
    if (reset) delete source[key()];
    for (const tab of $$('[data-mode]', form)) tab.setAttribute('aria-pressed', tab.dataset.mode === mode);
    $('#scheduleDateFields').hidden = dateField.disabled = mode !== 'date';
    $('#scheduleWeekField').hidden = mode !== 'week';
    dateField.value = date;
    weekField.value = weekday;
    $('#scheduleQuick').value = '';
    $('#scheduleHint').textContent = mode === 'date'
      ? 'Os horários desta data substituem o expediente semanal e as pausas diárias.'
      : mode === 'week' ? 'Repete toda semana, exceto em feriados e datas personalizadas. As pausas diárias são descontadas.'
      : 'Os intervalos ficam indisponíveis todos os dias, exceto nas datas personalizadas.';
    $('#scheduleHeading').textContent = mode === 'breaks' ? 'Pausas' : 'Períodos de atendimento';
    showPeriods(mode === 'date' ? StudioSchedule.forDate(date, source)
      : mode === 'week' ? StudioSchedule.regular(weekday, source) : source.pausas || []);
    preview();
  }

  function switchTo(target, selectedDate = date, day = weekday) {
    if (dirty && !window.confirm('Descartar as alterações deste horário?')) {
      dateField.value = date;
      weekField.value = weekday;
      $('#scheduleQuick').value = '';
      return;
    }
    mode = target;
    date = selectedDate;
    weekday = day;
    load();
  }

  for (const tab of $$('[data-mode]', form)) {
    tab.onclick = () => { if (mode !== tab.dataset.mode) switchTo(tab.dataset.mode); };
  }
  dateField.onchange = () => {
    if (dateField.validity.valid) switchTo('date', dateField.value);
  };
  $('#scheduleQuick').onchange = (event) => {
    if (event.target.value) switchTo('date', event.target.value);
  };
  weekField.onchange = () => switchTo('week', date, Number(weekField.value));
  rows.oninput = blocks.oninput = changed;
  $('#blockPeriod').onclick = () => {
    const [from, to] = $$('input', rows).slice(0, 2).map((input) => minutesOf(input.value));
    const start = from <= 750 && to >= 810 ? 750 : from;
    if (!Number.isFinite(start) || !Number.isFinite(to)) return error('Confira o período de atendimento.');
    addRow([start, Math.min(start + 60, Math.floor(to / 15) * 15)], blocks);
    changed();
    $('input', blocks.lastElementChild).focus();
  };
  $('#resetPeriods').onclick = () => load(true);
  $('#clearPeriods').onclick = () => {
    showPeriods([]);
    changed();
  };
  $('#addPeriod').onclick = () => {
    const last = minutesOf(rows.lastElementChild?.querySelector('label:nth-child(2) input')?.value);
    const start = Number.isFinite(last) ? Math.ceil(last / 15) * 15 + 60 : mode === 'breaks' ? 750 : 540;
    const end = Math.min(1439, start + (mode === 'breaks' ? 60 : rows.childElementCount ? 180 : 600));
    addRow(start >= end ? [540, 600] : [start, end]);
    changed();
    $('input', rows.lastElementChild).focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fieldset = $('fieldset', form);
    if (state.user !== user || fieldset.disabled || $('#saveHours').disabled) return;
    try {
      const next = draft();
      fieldset.disabled = true;
      const saved = await studioDatabase.saveSchedule(next, revision);
      if (state.user !== user) return;
      hours = saved;
      busySlots.clear();
      renderOpeningHours();
      if (!form.isConnected || !$('#editorModal').classList.contains('open')) return;
      if (mode === 'date') {
        state.agendaDate = calendarDate(date);
        state.agendaView = 'day';
      }
      closeEditor();
      renderAgenda();
      toast('Horários atualizados.');
    } catch (e) {
      fieldset.disabled = false;
      error(databaseMessage(e));
    }
  };
  load();
}
