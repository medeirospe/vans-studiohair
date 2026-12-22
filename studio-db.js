const demoMode = new URLSearchParams(location.search).get('demo') === '1';
const studioDatabase = (() => {
  const url = 'https://pgwmopdyvvamrkbkjnry.supabase.co';
  const publishableKey = 'sb_publishable_EMKg1G4h-J62v-Bgobxj5Q_3F00AUYU';
  const callbackHash = new URLSearchParams(location.hash.slice(1));
  const callbackSearch = new URLSearchParams(location.search);
  const isConfirmationReturn = callbackHash.has('access_token') || callbackHash.has('error_code') || callbackSearch.has('code') || callbackSearch.has('error_code');
  const bucket = 'galeria-estudio';
  const statusBySituation = { pendente: 'pending', confirmado: 'confirmed', concluido: 'done', cancelado: 'cancelled' };
  const studioZone = 'America/Sao_Paulo';
  const dateTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: studioZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const offset = new Intl.DateTimeFormat('en', { timeZone: studioZone, timeZoneName: 'longOffset' });

  function client() {
    if (!api) throw new Error('Não foi possível carregar a conexão com o Supabase. Confira sua conexão e recarregue a página.');
    return api;
  }

  async function read(request) {
    const { data, error } = await request;
    if (error) throw error;
    return data;
  }

  async function list(table, selection = '*') {
    const records = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
      const page = await read(client().from(table).select(selection).order('id').range(start, start + pageSize - 1));
      records.push(...page);
      if (page.length < pageSize) return records;
    }
  }

  function localSlot(timestamp) {
    const parts = Object.fromEntries(dateTime.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }

  function timestamp(date, time) {
    const zone = offset.formatToParts(new Date(`${date}T${time}:00Z`)).find((part) => part.type === 'timeZoneName').value;
    return `${date}T${time}:00${zone === 'GMT' ? 'Z' : zone.slice(3)}`;
  }

  // A demonstração nem inicia uma sessão no projeto do salão.
  if (demoMode) return { localSlot, timestamp, read };
  const api = window.supabase?.createClient(url, publishableKey);

  async function schedule() {
    const { data, error } = await client().from('horarios_estudio').select('rules:regras,revision:revisao').eq('id', 1).single();
    // Durante a implantação, preserve a agenda padrão até instalar a migração.
    if (error?.code === 'PGRST205' || error?.code === '42P01') return { rules: {}, revision: null };
    if (error) throw error;
    return data;
  }

  async function saveSchedule(rules, revision) {
    const saved = await read(client().from('horarios_estudio').update({ regras: rules, revisao: revision + 1 })
      .eq('id', 1).eq('revisao', revision).select('rules:regras,revision:revisao').maybeSingle());
    if (!saved) throw new Error('Os horários mudaram em outra sessão. Atualize a página antes de editar.');
    return saved;
  }

  async function publicData() {
    const team = list('profissionais', 'id,nome,especialidade,ativo,servicos_habilitados')
      .then((rows) => ({ rows, visitScheduling: true }))
      .catch(async (error) => {
        if (error.code !== '42703' && error.code !== 'PGRST204') throw error;
        return { rows: await list('profissionais'), visitScheduling: false };
      });
    const [services, professionals, albums, hours] = await Promise.all([
      list('servicos'), team, list('albuns', 'id,nome,album_de_fotos(caminho_arquivo,capa,criado_em)'),
      schedule(),
    ]);
    return {
      hours,
      services: services.map((s) => ({ id: s.id, name: s.nome, category: s.categoria, price: s.preco_centavos / 100,
        duration: s.duracao_minutos, desc: s.descricao || '', active: s.ativo, icon: '✦' })),
      visitScheduling: professionals.visitScheduling,
      professionals: professionals.rows.map((p) => ({
        id: p.id, name: p.nome, role: p.especialidade || '', active: p.ativo,
        serviceIds: p.servicos_habilitados,
      })),
      albums: albums.map((a) => {
        const photos = [...a.album_de_fotos].sort((x, y) => x.criado_em.localeCompare(y.criado_em) || x.caminho_arquivo.localeCompare(y.caminho_arquivo));
        return { id: a.id, name: a.nome, cover: photos.find((p) => p.capa)?.caminho_arquivo || photos[0]?.caminho_arquivo || '', photos: photos.map((p) => p.caminho_arquivo) };
      }),
    };
  }

  async function appointments() {
    const rows = await list('agendamentos', '*,agendamento_servicos(numero_item,servico_id,nome_servico)');
    return rows.map((row) => {
      const lines = [...row.agendamento_servicos].sort((a, b) => a.numero_item - b.numero_item);
      const names = lines.map((item) => item.nome_servico);
      return { id: row.id, client: row.nome_cliente, clientId: row.cliente_id, professional: row.profissional_id,
        ...localSlot(row.inicio), startsAt: row.inicio, duration: (Date.parse(row.fim) - Date.parse(row.inicio)) / 60000,
        service: names.join(' + '), serviceNames: names, serviceIds: lines.map((item) => item.servico_id),
        visitId: row.visita_id, visitOrder: row.visita_ordem, price: Number(row.total_centavos) / 100,
        status: statusBySituation[row.situacao], notes: row.observacoes || '', cancellationReason: row.motivo_cancelamento,
        cancelledAt: row.cancelado_em, cancelledBy: row.cancelado_por_tipo };
    });
  }

  async function profile(user) {
    const row = await read(client().from('perfis').select('*').eq('id', user.id).maybeSingle());
    return { name: row?.nome || user.user_metadata?.name || user.email.split('@')[0],
      phone: (row ? row.telefone : user.user_metadata?.phone) ?? '', birthday: row?.data_nascimento || '', email: user.email, exists: Boolean(row) };
  }

  function saveProfile(id, profile, { create = false } = {}) {
    const fields = { nome: profile.name, telefone: profile.phone || null, data_nascimento: profile.birthday || null };
    const table = client().from('perfis');
    if (create) return read(table.upsert({ id, ...fields }, { onConflict: 'id', ignoreDuplicates: true }));
    return read(table.update(fields).eq('id', id));
  }

  const rpc = (name, fields = {}) => read(client().rpc(name, fields));

  async function busy(professional, date) {
    const rows = await rpc('horarios_ocupados', { p_profissional_id: professional, p_data: date });
    return rows.map((row) => ({ ...localSlot(row.inicio), professional,
      duration: (Date.parse(row.fim) - Date.parse(row.inicio)) / 60000, status: 'confirmed' }));
  }

  const saveService = (item) => read(client().from('servicos').upsert({ id: item.id, nome: item.name,
    categoria: item.category, descricao: item.desc || null, preco_centavos: Math.round(item.price * 100),
    duracao_minutos: item.duration, ativo: item.active }));

  const saveProfessional = (item) => read(client().from('profissionais').upsert({
    id: item.id, nome: item.name, especialidade: item.role || null, ativo: item.active,
    ...(item.serviceIds ? { servicos_habilitados: item.serviceIds } : {}),
  }));

  const saveAlbum = (item) => read(client().from('albuns').upsert({ id: item.id, nome: item.name }));
  const remove = (table, id) => read(client().from(table).delete().eq('id', id));
  const storage = () => client().storage.from(bucket);
  const upload = (path, blob) => read(storage().upload(path, blob, { contentType: blob.type }));
  const removePhotos = (paths) => paths.length ? read(storage().remove(paths)) : Promise.resolve();
  const photoUrl = (path) => storage().getPublicUrl(path).data.publicUrl;

  return { client, read, rpc, publicData, appointments, profile, saveProfile, timestamp, busy, isConfirmationReturn,
    saveSchedule, saveService, saveProfessional, saveAlbum, remove, upload, removePhotos, photoUrl };
})();
