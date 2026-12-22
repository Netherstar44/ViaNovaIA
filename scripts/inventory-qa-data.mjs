import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const groups = ['userIds', 'serviceIds'];
const idFormat = /^[a-zA-Z0-9_-]{1,128}$/;

export function parseInventory(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 32768) throw new Error('Manifiesto demasiado grande.');
  const parsed = JSON.parse(raw);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' || Object.keys(parsed).some(key => !groups.includes(key))) {
    throw new Error('Formato esperado: userIds y serviceIds.');
  }
  const lists = Object.fromEntries(groups.map(group => {
    const items = Object.hasOwn(parsed, group) ? parsed[group] : [];
    if (!Array.isArray(items) || items.length > 100 || items.some(id => typeof id !== 'string' || !idFormat.test(id))) {
      throw new Error(`IDs no válidos en ${group}.`);
    }
    return [group, [...new Set(items)]];
  }));
  if (!lists.userIds.length && !lists.serviceIds.length) throw new Error('Indica al menos un ID exacto.');
  return lists;
}

export async function inventoryQa(sql, { userIds, serviceIds }) {
  // Las dependencias del servicio solo siguen serviceIds explícitos. Los servicios
  // asociados a un usuario no amplían la selección. Los conteos pueden solaparse.
  const [rows] = await sql.transaction(tx => [tx`
    WITH target_users AS (SELECT id, username FROM users WHERE id = ANY(${userIds}::varchar[])),
    target_services AS (SELECT id, image_url FROM services WHERE id = ANY(${serviceIds}::varchar[])),
    target_slots AS (SELECT id FROM availability_slots WHERE service_id IN (SELECT id FROM target_services)),
    target_trips AS (SELECT id, status FROM trips WHERE user_id IN (SELECT id FROM target_users)),
    target_conversations AS (SELECT id FROM conversations WHERE user_id IN (SELECT id FROM target_users))
    SELECT
      (SELECT count(*)::int FROM target_users) AS users_found,
      (SELECT count(*)::int FROM target_services) AS services_found,
      (SELECT count(*)::int FROM target_services WHERE COALESCE(image_url, '') ~ '^[[:space:]]*$') AS services_without_image_url,
      (SELECT count(*)::int FROM target_slots) AS service_slots,
      (SELECT count(*)::int FROM bookings WHERE slot_id IN (SELECT id FROM target_slots)) AS service_bookings,
      (SELECT count(*)::int FROM comments WHERE location_id IN (SELECT id FROM target_services)) AS location_comments,
      (SELECT count(*)::int FROM trip_stops WHERE item_type = 'service' AND item_id IN (SELECT id FROM target_services)) AS service_trip_stops,
      (SELECT count(*)::int FROM services WHERE provider_username IN (SELECT username FROM target_users)) AS associated_services,
      (SELECT count(*)::int FROM target_trips) AS trips,
      (SELECT count(*)::int FROM target_trips WHERE status = 'draft') AS draft_trips,
      (SELECT count(*)::int FROM trip_stops WHERE trip_id IN (SELECT id FROM target_trips)) AS trip_stops,
      (SELECT count(*)::int FROM payment_intents WHERE user_id IN (SELECT id FROM target_users) OR trip_id IN (SELECT id FROM target_trips)) AS payment_intents,
      (SELECT count(*)::int FROM user_roles WHERE user_id IN (SELECT id FROM target_users)) AS user_roles,
      (SELECT count(*)::int FROM target_conversations) AS conversations,
      (SELECT count(*)::int FROM messages WHERE conversation_id IN (SELECT id FROM target_conversations)) AS conversation_messages,
      (SELECT count(*)::int FROM notifications WHERE provider_username IN (SELECT username FROM target_users) OR traveler_username IN (SELECT username FROM target_users)) AS notifications
  `], { isolationLevel: 'RepeatableRead', readOnly: true });
  return { mode: 'dry-run', requested: { users: userIds.length, services: serviceIds.length }, counts: rows[0] };
}

async function main(args) {
  if (args.length !== 2 || args[0] !== '--dry-run' || !args[1]) {
    throw new Error('Uso: node scripts/inventory-qa-data.mjs --dry-run <manifiesto-privado.json>');
  }
  const databaseUrl = process.env.QA_INVENTORY_DATABASE_URL;
  if (!databaseUrl) throw new Error('Falta QA_INVENTORY_DATABASE_URL (usuario de solo lectura).');
  const file = await readFile(args[1], 'utf8');
  const targets = parseInventory(file);
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(databaseUrl, { fetchOptions: { signal: AbortSignal.timeout(15000) } });
  console.log(JSON.stringify(await inventoryQa(sql, targets), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    // No imprimir errores del proveedor: podrían incluir detalles privados.
    console.error('Inventario no ejecutado. Usa --dry-run con un manifiesto JSON de IDs exactos y una conexión de lectura explícita.');
    process.exitCode = 1;
  });
}
