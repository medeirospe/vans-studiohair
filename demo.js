// Ambiente de apresentação. Os dados fictícios pertencem a este navegador.
// A função roda somente com ?demo=1 e não usa Auth, Storage ou a API do salão.
const people = {
  client: { id: 'cliente-demo', email: 'cliente@example.com' },
  admin: { id: 'admin-demo', email: 'painel@example.com' },
};

function examples() {
  const services = [
    ['Corte feminino', 'Cortes', 90, 60, 'Corte personalizado e finalização.'],
    ['Morena iluminada', 'Coloração', 350, 180, 'Pontos de luz e tonalização.'],
    ['Hidratação', 'Tratamentos', 75, 45, 'Máscara nutritiva e finalização.'],
    ['Mechas', 'Coloração', 290, 150, 'Clareamento e tratamento dos fios.'],
    ['Penteado', 'Penteados', 160, 90, 'Produção para festas e eventos.'],
    ['Corte de cachos', 'Cortes', 110, 60, 'Definição e valorização da textura natural.'],
  ].map(([name, category, price, duration, desc]) => ({
    id: crypto.randomUUID(), name, category, price, duration, desc, icon: '✦', active: true,
  }));
  const professionals = [
    ['Helena Lima', 'Cortes e finalização'], ['Bianca Alves', 'Cor e mechas'], ['Luísa Prado', 'Cachos e penteados'],
  ].map(([name, role]) => ({ id: crypto.randomUUID(), name, role, active: true }));
  const profile = { name: 'Marina Souza', email: people.client.email, phone: '', birthday: '', exists: true };
  const today = studioClock().date;
  function workday(direction) {
    const d = calendarDate(today);
    do { d.setDate(d.getDate() + direction); } while (!StudioSchedule.forDate(isoDate(d), {}).length);
    return isoDate(d);
  }
  const past = workday(-1), next = workday(1);
  const bookings = [
    ['Beatriz Rocha', past, '10:00', 0, 0, 'done'],
    ['Carolina Reis', past, '14:00', 1, 1, 'done'],
    ['Isabela Melo', next, '11:00', 2, 5, 'confirmed'],
    ['Sofia Dias', next, '14:00', 1, 3, 'pending'],
  ].map(([client, date, time, pro, service, status]) => ({
    id: crypto.randomUUID(), client, clientId: null, professional: professionals[pro].id, date, time,
    startsAt: studioDatabase.timestamp(date, time), status, service: services[service].name,
    serviceIds: [services[service].id], serviceNames: [services[service].name],
    price: services[service].price, duration: services[service].duration,
    notes: '', cancellationReason: null,
  }));
  return { services, professionals, bookings, profile, albums: [], photos: {}, hours: { rules: {}, revision: 0 } };
}

function addDemoSpecialties(data) {
  for (const booking of data.bookings) {
    booking.serviceIds ??= booking.serviceNames.map((name) => data.services.find((s) => s.name === name)?.id ?? null);
  }
  if (data.specialtiesReady) return;
  let manicure = data.services.find((s) => searchText(s.name) === 'manicure');
  if (!manicure) {
    manicure = { id: crypto.randomUUID(), name: 'Manicure', category: 'Unhas', price: 45,
      duration: 45, desc: 'Preparação das unhas e esmaltação.', icon: '✦', active: true };
    data.services.push(manicure);
  }
  const skills = {
    'Helena Lima': ['Corte feminino', 'Hidratação'],
    'Bianca Alves': ['Morena iluminada', 'Mechas', 'Hidratação'],
    'Luísa Prado': ['Corte de cachos', 'Penteado'],
  };
  for (const person of data.professionals) {
    person.serviceIds ??= data.services.filter(s => skills[person.name]?.includes(s.name)).map(s => s.id);
  }
  data.professionals.push({ id: crypto.randomUUID(), name: 'Camila Reis', role: 'Manicure',
    serviceIds: [manicure.id], active: true });
  data.specialtiesReady = true;
}

// Uma única transação por operação evita que duas abas reservem a mesma vaga.
async function openDemoStore() {
  const database = await new Promise((resolve, reject) => {
    const open = indexedDB.open('vans-studiohair-demo', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('studio');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  function run(operation, write = false) {
    return new Promise((resolve, reject) => {
      const tx = database.transaction('studio', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('studio');
      const request = store.get('demo');
      let result;
      request.onsuccess = () => {
        try {
          const data = request.result || examples();
          if (write) addDemoSpecialties(data);
          result = operation(data);
          if (write) store.put(data, 'demo');
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(new Error('Não foi possível salvar a demonstração neste navegador.'));
    });
  }
  await run(() => {}, true);
  return { read: run, write: (operation) => run(operation, true) };
}

function saveBooking(data, fields, admin, editing) {
  const { bookings, services, professionals, profile } = data;
  const original = editing && bookings.find(item => item.id === fields.p_id);
  if (editing && (!admin || !original || !['pending', 'confirmed'].includes(original.status)))
    throw new Error('O agendamento mudou. Abra novamente os detalhes.');
  const items = fields.p_servicos?.map(id => services.find(s => s.id === id && s.active));
  if (items?.some(item => !item) || (!original && !items?.length)) throw new Error('Confira os serviços.');
  const person = professionals.find(p => p.id === fields.p_profissional_id);
  const serviceIds = items ? items.map(item => item.id) : original.serviceIds || [];
  if ((items || person?.id !== original.professional) &&
    (!person?.active || !serviceIds.length || serviceIds.some(id => !person.serviceIds?.includes(id)))) {
    throw new Error('Este profissional não está habilitado para todos os serviços escolhidos.');
  }
  const names = items ? items.map(s => s.name) : original.serviceNames;
  const record = {
    id: original?.id || crypto.randomUUID(),
    clientId: admin ? fields.p_cliente_id : people.client.id,
    client: admin ? fields.p_nome_cliente : profile.name,
    professional: fields.p_profissional_id,
    ...studioDatabase.localSlot(fields.p_inicio), startsAt: fields.p_inicio,
    status: original?.status || (admin ? 'confirmed' : 'pending'),
    serviceIds, serviceNames: names, service: names.join(' + '), notes: fields.p_observacoes,
    visitId: original?.visitId, visitOrder: original?.visitOrder,
    price: items ? items.reduce((sum, s) => sum + Math.round(s.price * 100), 0) / 100 : original.price,
    duration: items ? items.reduce((sum, s) => sum + s.duration, 0) : original.duration,
  };
  if (original && record.clientId !== original.clientId && clientHasConflict(record.clientId, record.date,
    minutesOf(record.time), minutesOf(record.time) + record.duration, bookings, record.id)) {
    throw new Error('Esta cliente já tem outro atendimento nesse intervalo.');
  }
  if (!original || ['date', 'time', 'professional', 'duration'].some(key => original[key] !== record[key])) {
    const periods = StudioSchedule.forDate(record.date, data.hours.rules);
    if (!professionals.some(p => p.id === record.professional && p.active) ||
        !StudioSchedule.fits(periods, minutesOf(record.time), record.duration) ||
        (record.visitId && bookings.some(item => item.visitId === record.visitId &&
          item.id !== record.id && item.date === record.date && item.status !== 'cancelled' &&
          overlapsAppointment(item, minutesOf(record.time), minutesOf(record.time) + record.duration))) ||
        bookingConflict(record, original?.id, bookings)) {
      throw Object.assign(new Error('O horário ficou indisponível.'), { code: '23P01' });
    }
  }
  if (original) Object.assign(original, record);
  else bookings.push(record);
  return record.id;
}

export async function startDemo() {
  const { read, write } = await openDemoStore();
  const roleKey = 'vans-demo-role';
  let role = sessionStorage.getItem(roleKey);
  const admin = () => role === 'admin';
  const photoUrls = new Map();
  function manage(change) {
    if (!admin()) throw new Error('Entre no painel da demonstração.');
    return write(change);
  }
  function upsert(table, item) {
    return manage(data => {
      const existing = data[table].find(x => x.id === item.id);
      if (existing) Object.assign(existing, item);
      else data[table].push(item);
    });
  }
  async function publicData() {
    return read(({ services, professionals, albums, photos, hours }) => {
      for (const [key, url] of photoUrls) {
        if (!photos[key]) {
          URL.revokeObjectURL(url);
          photoUrls.delete(key);
        }
      }
      for (const [key, blob] of Object.entries(photos)) {
        if (!photoUrls.has(key)) photoUrls.set(key, URL.createObjectURL(blob));
      }
      const visible = item => admin() || item.active;
      return { services: services.filter(visible), professionals: professionals.filter(visible), albums, hours, visitScheduling: true };
    });
  }
  async function rpc(name, fields = {}) {
    if (name === 'eh_administrador') return admin();
    if (name === 'buscar_cliente_por_email') return admin() && fields.p_email === people.client.email ? people.client.id : null;
    if (name === 'atualizar_fotos_album') return manage(data => {
      const album = data.albums.find(a => a.id === fields.p_album);
      if (!album || !sameRecord(albumPhotos(album), fields.p_anteriores)) throw new Error('O álbum mudou. Abra novamente.');
      album.photos = fields.p_fotos;
      album.cover = fields.p_capa;
    });
    return write(data => {
      if (name === 'criar_visita') {
        const { p_etapas, p_inicio, p_visita_id, p_observacoes } = fields;
        if (data.bookings.some(item => item.visitId === p_visita_id)) return p_visita_id;
        const start = studioDatabase.localSlot(p_inicio);
        const first = minutesOf(start.time);
        const parts = visitTimeline(p_etapas.map(item => ({ ...item, duration: item.duracao })), first);
        if (!parts.length || !StudioSchedule.fits(StudioSchedule.forDate(start.date, data.hours.rules), first, parts.at(-1).to - first))
          throw new Error('A visita precisa caber inteira no expediente.');
        for (const [index, part] of parts.entries()) {
          saveBooking(data, { p_profissional_id: part.profissional_id, p_servicos: part.servicos,
            p_inicio: studioDatabase.timestamp(start.date, formatTime(part.from)), p_observacoes }, false, false);
          const booking = data.bookings.at(-1);
          if (Math.round(booking.price * 100) !== part.preco_centavos || booking.duration !== part.duracao)
            throw new Error('O catálogo mudou. Confira o resumo atualizado.');
          Object.assign(booking, { visitId: p_visita_id, visitOrder: index + 1 });
        }
        return p_visita_id;
      }
      if (name === 'criar_agendamento' || name === 'editar_agendamento')
        return saveBooking(data, fields, admin(), name === 'editar_agendamento');
      const booking = data.bookings.find(item => item.id === fields.p_id);
      if (!booking || !['pending', 'confirmed'].includes(booking.status)) throw new Error('Confira a situação da reserva.');
      if (name === 'cancelar_agendamento' && (admin() || canCancelClientAppointment(booking))) {
        booking.status = 'cancelled';
        booking.cancellationReason = fields.p_motivo;
        booking.cancelledAt = new Date().toISOString();
        booking.cancelledBy = admin() ? 'administrador' : 'cliente';
      } else if (name === 'alterar_situacao_agendamento' && admin()) {
        const started = appointmentHasStarted(booking);
        if (fields.p_situacao === 'confirmado' && booking.status === 'pending' && !started) booking.status = 'confirmed';
        else if (fields.p_situacao === 'concluido' && started) booking.status = 'done';
        else throw new Error('Confira o horário e a situação atual do agendamento.');
      } else throw new Error('Ação indisponível.');
    });
  }

  const auth = {
    onAuthStateChange() {},
    getSession: () => ({ data: { session: people[role] ? { user: people[role] } : null } }),
    signOut() {
      role = null;
      sessionStorage.removeItem(roleKey);
      return { data: null };
    },
  };

  async function enter(nextRole, serviceId) {
    if (role !== nextRole || !state.user) {
      clearAccount();
      role = nextRole;
      sessionStorage.setItem(roleKey, role);
      await activateSession(people[role], role);
    }
    if (admin()) {
      navigate('admin');
      selectAdminTab('dashboard');
      $('#dashboardAllHistory').click();
    } else {
      if (serviceId) state.booking.services = [serviceId];
      navigate('booking');
      selectClientTab(serviceId || !appointments.length ? 'booking' : 'appointments');
    }
  }

  const bar = document.createElement('aside');
  bar.id = 'demoBar';
  bar.setAttribute('aria-label', 'Demonstração do salão');
  bar.innerHTML = `<div><b>Demonstração</b><span>Dados fictícios · Reservas só neste navegador</span></div>
    <button data-demo-role="client">Cliente</button><button data-demo-role="admin">Painel</button>
    <button id="resetDemo" title="Restaurar dados fictícios">Reiniciar</button>`;
  document.body.prepend(bar);
  document.title = "Demonstração · Van's Studio Hair";
  for (const button of $$('[data-demo-role]', bar))
    button.onclick = () => enter(button.dataset.demoRole);
  $('#resetDemo').onclick = async () => {
    if (!confirm('Reiniciar a demonstração e apagar apenas as alterações de teste deste navegador?')) return;
    await write(data => {
      Object.assign(data, examples(), { specialtiesReady: false });
      addDemoSpecialties(data);
    });
    auth.signOut();
    location.replace(location.pathname + '?demo=1');
    location.reload();
  };
  document.addEventListener('click', event => {
    if (event.target.closest('a[href^="tel:"], a[href^="https://wa.me/"]')) {
      event.preventDefault();
      toast('Demonstração: chamadas e mensagens para o salão estão desativadas.');
    }
  }, true);
  return {
    enter, rpc, publicData, client: () => ({ auth }),
    profile: () => read(data => data.profile),
    saveProfile: (_, profile) => write(data => { data.profile = { ...profile, exists: true }; }),
    appointments: () => read(data => data.bookings.filter(item => admin() || item.clientId === people.client.id)),
    busy: (professional, date) => read(data => data.bookings.filter(item =>
      item.professional === professional && item.date === date && item.status !== 'cancelled')),
    saveSchedule: (rules, revision) => manage(data => {
      if (data.hours.revision !== revision) throw new Error('A agenda mudou. Recarregue a página.');
      data.hours = { rules, revision: revision + 1 };
      return data.hours;
    }),
    saveService: item => upsert('services', item),
    saveProfessional: item => upsert('professionals', item),
    saveAlbum: item => manage(data => {
      const album = data.albums.find(a => a.id === item.id);
      if (album) album.name = item.name;
      else data.albums.push({ ...item, photos: [], cover: '' });
    }),
    remove: (table, id) => manage(data => {
      const key = table === 'albuns' ? 'albums' : 'services';
      data[key] = data[key].filter(item => item.id !== id);
    }),
    upload: (key, blob) => manage(data => { data.photos[key] = blob; }),
    removePhotos: keys => manage(data => { for (const key of keys) delete data.photos[key]; }),
    photoUrl: key => photoUrls.get(key),
  };
}
