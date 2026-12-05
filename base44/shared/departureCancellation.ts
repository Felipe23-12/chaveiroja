import { distanceKm } from './requestDispatch.ts';
import { requestClientId } from './serviceRequestOwner.ts';

const minute = 60000;
const maxGap = 3 * minute;
const nearKm = 5;
const activeStatuses = ['accepted', 'on_the_way'];

function validPoint(lat, lng) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

function serviceLimit(request, start) {
  if (request.urgency === 'urgent') return 35 + (request.arrival_extra_minutes === 15 ? 15 : 0);
  // Same arrival limits shown on the dashboard, using the time the job became active.
  const hour = Number(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23',
  }).format(new Date(start)));
  const distance = request.distance_km;
  if ((hour >= 18 || hour < 6) && Number.isFinite(distance) && distance >= 0) {
    if (request.service_type === 'Confecção de Chave de Carro' && distance <= 25) return 60;
    if (request.service_type?.startsWith('Abertura') && distance <= 20) return 55;
  }
  return 90;
}

export function observeDeparture(request, data, now = Date.now()) {
  if (request.apple_review || !activeStatuses.includes(request.status) || request.locksmith_arrived || request.client_arrived_confirmed || request.client_confirmed || request.start_photos?.length || request.end_photos?.length) return null;
  const start = Date.parse(request.queued_at ? request.departure_clock_at : request.accepted_at);
  if (!Number.isFinite(start)) return null;
  const { gps_accuracy_m: accuracy, gps_observed_ms: sample, locksmith_lat: lat, locksmith_lng: lng } = data;
  if (!validPoint(lat, lng) || !validPoint(request.customer_lat, request.customer_lng) || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 50 || !Number.isFinite(sample) || sample < start || sample < now - 30000 || sample > now + 5000) return null;
  const previous = request.departure_observation;
  if (previous?.protected || sample <= (previous?.last_ms || 0)) return null;
  const target = { lat: request.customer_lat, lng: request.customer_lng };
  const point = { lat, lng };
  const lastKnown = validPoint(request.locksmith_lat, request.locksmith_lng) ? { lat: request.locksmith_lat, lng: request.locksmith_lng } : null;
  const reference = previous || lastKnown;
  const moved = reference ? distanceKm(reference, point) : 0;
  const protectedTrip = moved >= 0.1 || distanceKm(target, point) <= nearKm;
  const continuous = previous && sample - previous.last_ms <= maxGap;
  const baseline = continuous ? previous : { lat, lng, first_ms: sample };
  const observation = { lat: baseline.lat, lng: baseline.lng, first_ms: baseline.first_ms, last_ms: sample, protected: protectedTrip };
  const due = start + serviceLimit(request, start) * minute * 2 / 3;
  // A late or interrupted GPS session is not evidence the professional stayed put.
  return { observation, start, stationary: Boolean(!protectedTrip && continuous && baseline.first_ms <= start + maxGap && sample >= due && moved <= 0.05) };
}

export async function cancelIfStillAtOrigin(entity, messages, request, signal) {
  if (!signal?.stationary || !request.updated_date || !request.locksmith_id) return null;
  const clientId = requestClientId(request);
  if (!clientId) return null;
  const count = await messages.count({
    client_id: clientId, locksmith_id: request.locksmith_id,
    sender_type: { $in: ['customer', 'locksmith'] },
    created_date: { $gte: new Date(Math.max(signal.start, Date.now() - 10 * minute)).toISOString() },
  });
  if (count !== 0) return null;
  const reason = 'O GPS indicou que o chaveiro ainda não havia saído após dois terços do prazo. O chamado foi encerrado automaticamente, sem taxa.';
  const claimed = await entity.updateMany({ id: request.id, status: request.status, updated_date: request.updated_date }, { $set: {
    status: 'cancelled', cancelled_by: 'sistema', cancellation_fee: 0,
    cancellation_locksmith_amount: 0, cancellation_app_fee: 0,
    ringing_locksmith_ids: [], ringing_locksmith_user_ids: [],
  } });
  if (claimed.updated !== 1) return await entity.get(request.id);
  // Publish the cancellation to connected screens; bulk writes don't emit the record event.
  return await entity.update(request.id, { cancellation_reason: reason });
}