import AsyncStorage from '@react-native-async-storage/async-storage';

import type { CustomerVehicle } from '@/lib/booking/types';
import { toTitleCaseLabel, toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';
import {
  addUserVehicleRemote,
  getActiveUserVehicleIdRemote,
  listUserVehiclesRemote,
  removeUserVehicleRemote,
  setActiveUserVehicleRemote,
  syncLocalVehiclesToRemote,
  updateUserVehicleRemote,
} from '@/lib/booking/vehicleRepository';

const VEHICLES_KEY = '@pitstop/customer-vehicles/v1';
const ACTIVE_VEHICLE_KEY = '@pitstop/active-vehicle/v1';
const LEGACY_PROFILE_PREFIX = '@pitstop/car-profile/';

type VehicleMap = Record<string, CustomerVehicle[]>;
type ActiveVehicleMap = Record<string, string>;

function nowIso(): string {
  return new Date().toISOString();
}

function id(): string {
  return `veh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function bucket(customerId: string): string {
  return customerId.trim();
}

async function readMap(): Promise<VehicleMap> {
  try {
    const raw = await AsyncStorage.getItem(VEHICLES_KEY);
    const parsed = raw ? (JSON.parse(raw) as VehicleMap) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeMap(map: VehicleMap): Promise<void> {
  await AsyncStorage.setItem(VEHICLES_KEY, JSON.stringify(map));
}

async function readActiveMap(): Promise<ActiveVehicleMap> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_VEHICLE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ActiveVehicleMap) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeActiveMap(map: ActiveVehicleMap): Promise<void> {
  await AsyncStorage.setItem(ACTIVE_VEHICLE_KEY, JSON.stringify(map));
}

async function writeLocalCache(customerId: string, rows: CustomerVehicle[], activeVehicleId?: string | null): Promise<void> {
  const key = bucket(customerId);
  const map = await readMap();
  map[key] = rows;
  await writeMap(map);

  const activeMap = await readActiveMap();
  const activeId = activeVehicleId ?? rows[0]?.id;
  if (activeId) activeMap[key] = activeId;
  else delete activeMap[key];
  await writeActiveMap(activeMap);

  const primary = rows.find((row) => row.id === activeId) ?? rows[0];
  if (primary) {
    await AsyncStorage.setItem(
      `${LEGACY_PROFILE_PREFIX}${customerId}`,
      JSON.stringify({ carType: primary.makeModel }),
    );
  } else {
    await AsyncStorage.removeItem(`${LEGACY_PROFILE_PREFIX}${customerId}`);
  }
}

export async function getActiveVehicleId(customerId: string): Promise<string | null> {
  const remoteActiveId = await getActiveUserVehicleIdRemote(customerId);
  if (remoteActiveId) return remoteActiveId;

  const map = await readActiveMap();
  return map[bucket(customerId)] ?? null;
}

async function migrateLegacyProfile(customerId: string): Promise<CustomerVehicle[]> {
  try {
    const raw = await AsyncStorage.getItem(`${LEGACY_PROFILE_PREFIX}${customerId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { carType?: string };
    if (!parsed.carType?.trim()) return [];
    const vehicle: CustomerVehicle = {
      id: id(),
      label: toTitleCaseLabelTrimmed(parsed.carType),
      makeModel: toTitleCaseLabelTrimmed(parsed.carType),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const map = await readMap();
    map[bucket(customerId)] = [vehicle];
    await writeMap(map);
    return map[bucket(customerId)];
  } catch {
    return [];
  }
}

async function readLocalVehicles(customerId: string): Promise<CustomerVehicle[]> {
  const map = await readMap();
  const rows = map[bucket(customerId)] ?? [];
  if (rows.length) {
    return rows
      .map((row) => ({
        ...row,
        label: toTitleCaseLabel(row.label),
        makeModel: toTitleCaseLabel(row.makeModel),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return migrateLegacyProfile(customerId);
}

async function resolveVehiclesFromRemote(customerId: string): Promise<CustomerVehicle[] | null> {
  const remoteRows = await listUserVehiclesRemote(customerId);
  if (remoteRows.length) {
    const activeId = (await getActiveUserVehicleIdRemote(customerId)) ?? remoteRows[0]?.id ?? null;
    await writeLocalCache(customerId, remoteRows, activeId);
    return remoteRows;
  }

  const localRows = await readLocalVehicles(customerId);
  if (!localRows.length) return [];

  const activeMap = await readActiveMap();
  const activeId = activeMap[bucket(customerId)] ?? localRows[0]?.id ?? null;
  const synced = await syncLocalVehiclesToRemote(customerId, localRows, activeId);
  if (synced.length) {
    const syncedActiveId = (await getActiveUserVehicleIdRemote(customerId)) ?? synced[0]?.id ?? null;
    await writeLocalCache(customerId, synced, syncedActiveId);
    return synced;
  }

  return null;
}

export async function listCustomerVehicles(customerId: string): Promise<CustomerVehicle[]> {
  const remoteResolved = await resolveVehiclesFromRemote(customerId);
  if (remoteResolved) return remoteResolved;
  return readLocalVehicles(customerId);
}

export async function setActiveVehicle(customerId: string, vehicleId: string): Promise<CustomerVehicle | null> {
  const remotePicked = await setActiveUserVehicleRemote(customerId, vehicleId);
  if (remotePicked) {
    const rows = await listCustomerVehicles(customerId);
    await writeLocalCache(customerId, rows, remotePicked.id);
    return remotePicked;
  }

  const map = await readMap();
  const key = bucket(customerId);
  const rows = map[key] ?? [];
  const idx = rows.findIndex((row) => row.id === vehicleId);
  if (idx < 0) return null;

  const [picked] = rows.splice(idx, 1);
  picked.updatedAt = nowIso();
  map[key] = [picked, ...rows];
  await writeMap(map);

  const activeMap = await readActiveMap();
  activeMap[key] = vehicleId;
  await writeActiveMap(activeMap);
  await AsyncStorage.setItem(
    `${LEGACY_PROFILE_PREFIX}${customerId}`,
    JSON.stringify({ carType: picked.makeModel }),
  );
  return picked;
}

export async function addCustomerVehicle(
  customerId: string,
  input: { label?: string; makeModel: string; color?: string; plate?: string },
): Promise<CustomerVehicle[]> {
  const current = await getActiveVehicle(customerId);
  const makeCurrent = !current;
  const remoteCreated = await addUserVehicleRemote(customerId, { ...input, setActive: makeCurrent });
  if (remoteCreated) {
    const rows = await listCustomerVehicles(customerId);
    await writeLocalCache(customerId, rows, makeCurrent ? remoteCreated.id : current?.id ?? null);
    return rows;
  }

  const map = await readMap();
  const key = bucket(customerId);
  const row: CustomerVehicle = {
    id: id(),
    label: toTitleCaseLabelTrimmed(input.label) || toTitleCaseLabelTrimmed(input.makeModel),
    makeModel: toTitleCaseLabelTrimmed(input.makeModel),
    color: input.color?.trim() || undefined,
    plate: input.plate?.trim() || undefined,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    isActive: makeCurrent,
  };
  map[key] = [row, ...(map[key] ?? [])];
  await writeMap(map);
  if (makeCurrent) {
    const activeMap = await readActiveMap();
    activeMap[key] = row.id;
    await writeActiveMap(activeMap);
    await AsyncStorage.setItem(`${LEGACY_PROFILE_PREFIX}${customerId}`, JSON.stringify({ carType: row.makeModel }));
  }
  return map[key];
}

export async function updateCustomerVehicle(
  customerId: string,
  vehicleId: string,
  input: Partial<Pick<CustomerVehicle, 'label' | 'makeModel' | 'color' | 'plate'>>,
): Promise<CustomerVehicle[]> {
  const remoteUpdated = await updateUserVehicleRemote(customerId, vehicleId, input);
  if (remoteUpdated) {
    const rows = await listCustomerVehicles(customerId);
    const activeId = (await getActiveUserVehicleIdRemote(customerId)) ?? rows[0]?.id ?? null;
    await writeLocalCache(customerId, rows, activeId);
    return rows;
  }

  const map = await readMap();
  const key = bucket(customerId);
  map[key] = (map[key] ?? []).map((row) => {
    if (row.id !== vehicleId) return row;
    return {
      ...row,
      label: toTitleCaseLabelTrimmed(input.label) || row.label,
      makeModel: toTitleCaseLabelTrimmed(input.makeModel) || row.makeModel,
      color: input.color?.trim() || row.color,
      plate: input.plate?.trim() || row.plate,
      updatedAt: nowIso(),
    };
  });
  await writeMap(map);
  const primary = map[key]?.[0];
  if (primary) {
    await AsyncStorage.setItem(`${LEGACY_PROFILE_PREFIX}${customerId}`, JSON.stringify({ carType: primary.makeModel }));
  }
  return map[key] ?? [];
}

export async function removeCustomerVehicle(customerId: string, vehicleId: string): Promise<CustomerVehicle[]> {
  const key = bucket(customerId);
  const localRows = await readLocalVehicles(customerId);
  const activeMap = await readActiveMap();
  const localActiveId = activeMap[key] ?? localRows.find((row) => row.isActive)?.id ?? null;
  const remoteActiveId = await getActiveUserVehicleIdRemote(customerId);
  const deletedWasActive =
    localActiveId === vehicleId ||
    remoteActiveId === vehicleId ||
    localRows.some((row) => row.id === vehicleId && row.isActive);

  const remoteRemoved = await removeUserVehicleRemote(customerId, vehicleId);
  let remaining = localRows.filter((row) => row.id !== vehicleId);

  if (remoteRemoved) {
    remaining = await listUserVehiclesRemote(customerId);
  }

  const currentStillPresent =
    !!localActiveId && localActiveId !== vehicleId && remaining.some((row) => row.id === localActiveId);
  const nextActiveId = remaining.length
    ? deletedWasActive || !currentStillPresent
      ? remaining[0].id
      : localActiveId
    : null;

  if (remoteRemoved && nextActiveId) {
    await setActiveUserVehicleRemote(customerId, nextActiveId);
    remaining = remaining.map((row) => ({ ...row, isActive: row.id === nextActiveId }));
  } else if (remaining.length) {
    remaining = remaining.map((row) => ({ ...row, isActive: row.id === nextActiveId }));
  }

  // Write the post-delete cache before any later list/sync so a removed vehicle cannot be restored.
  await writeLocalCache(customerId, remaining, nextActiveId);
  return remaining;
}

export async function getActiveVehicle(customerId: string): Promise<CustomerVehicle | null> {
  const rows = await listCustomerVehicles(customerId);
  if (!rows.length) return null;

  const activeId = await getActiveVehicleId(customerId);
  if (!activeId) return rows.find((row) => row.isActive) ?? rows[0] ?? null;
  return rows.find((row) => row.id === activeId) ?? rows.find((row) => row.isActive) ?? rows[0] ?? null;
}

export async function loadVehiclePickerState(customerId: string): Promise<{
  vehicles: CustomerVehicle[];
  activeVehicle: CustomerVehicle | null;
}> {
  const vehicles = await listCustomerVehicles(customerId);
  const activeVehicle = await getActiveVehicle(customerId);
  return { vehicles, activeVehicle };
}

export async function getPrimaryVehicle(customerId: string): Promise<CustomerVehicle | null> {
  const explicit = await getActiveVehicle(customerId);
  if (explicit) return explicit;
  const rows = await listCustomerVehicles(customerId);
  return rows[0] ?? null;
}

/** Keep primary vehicle in sync when the Home tab car profile card is saved. */
export async function syncPrimaryVehicleFromCarType(customerId: string, carType: string): Promise<void> {
  const trimmed = toTitleCaseLabelTrimmed(carType);
  if (!trimmed) return;
  const rows = await listCustomerVehicles(customerId);
  if (!rows.length) {
    await addCustomerVehicle(customerId, { makeModel: trimmed, label: trimmed });
    return;
  }
  await updateCustomerVehicle(customerId, rows[0].id, { makeModel: trimmed, label: trimmed });
}
