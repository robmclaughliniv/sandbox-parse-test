import type { HeaderFields } from "./types";

const SAVE_HEADER_TYPE = {
  UE425EngineUpdate: 7,
  AddedModdingParams: 8,
  AddedSaveIdentifier: 10,
  AddedWorldPartitionSupport: 11,
  AddedSaveModificationChecksum: 12,
  AddedIsCreativeModeEnabled: 13,
  AddedSaveName: 14,
} as const;

const EPOCH_TICKS = 621355968000000000n;

function readInt32(view: DataView, offset: number): number {
  return view.getInt32(offset, true);
}

function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readUint64(view: DataView, offset: number): bigint {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return (BigInt(hi) << 32n) | BigInt(lo);
}

function readByte(view: DataView, offset: number): number {
  return view.getUint8(offset);
}

function readString(view: DataView, buffer: ArrayBuffer, offset: { value: number }): string {
  const length = readInt32(view, offset.value);
  offset.value += 4;
  if (length === 0) {
    return "";
  }
  const bytes = Math.abs(length);
  const start = offset.value;
  if (length > 0) {
    const end = start + bytes - 1;
    const slice = new Uint8Array(buffer, start, bytes - 1);
    offset.value = end + 1;
    return new TextDecoder("utf-8").decode(slice);
  }
  const byteCount = bytes * 2 - 2;
  const slice = new Uint8Array(buffer, start, byteCount);
  offset.value = start + byteCount + 2;
  return new TextDecoder("utf-16le").decode(slice);
}

function md5ToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function readSaveHeader(buffer: ArrayBuffer): { fields: HeaderFields; headerByteLength: number } {
  const view = new DataView(buffer);
  const offset = { value: 0 };

  const saveHeaderVersion = readUint32(view, offset.value);
  offset.value += 4;
  const saveVersion = readUint32(view, offset.value);
  offset.value += 4;
  const buildVersion = readUint32(view, offset.value);
  offset.value += 4;

  const fields: HeaderFields = {
    saveHeaderVersion,
    saveVersion,
    buildVersion,
    mapName: "",
    mapOptions: "",
    sessionName: "",
    playDurationSeconds: 0,
    saveDateTimeTicks: 0n,
    sessionVisibility: 0,
  };

  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedSaveName) {
    fields.saveName = readString(view, buffer, offset);
  }
  fields.mapName = readString(view, buffer, offset);
  fields.mapOptions = readString(view, buffer, offset);
  fields.sessionName = readString(view, buffer, offset);
  fields.playDurationSeconds = readUint32(view, offset.value);
  offset.value += 4;
  fields.saveDateTimeTicks = readUint64(view, offset.value);
  offset.value += 8;
  const unixMs = (fields.saveDateTimeTicks - EPOCH_TICKS) / 10000n;
  fields.saveDateTimeIso = new Date(Number(unixMs)).toISOString();
  fields.sessionVisibility = readByte(view, offset.value);
  offset.value += 1;

  if (saveHeaderVersion >= SAVE_HEADER_TYPE.UE425EngineUpdate) {
    fields.editorObjectVersion = readUint32(view, offset.value);
    offset.value += 4;
  }
  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedModdingParams) {
    fields.modMetadataRaw = readString(view, buffer, offset);
    fields.modFlags = readUint32(view, offset.value);
    offset.value += 4;
  }
  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedSaveIdentifier) {
    fields.saveIdentifier = readString(view, buffer, offset);
  }
  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedWorldPartitionSupport) {
    fields.isPartitionedWorld = readUint32(view, offset.value);
    offset.value += 4;
  }
  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedSaveModificationChecksum) {
    const isValid = readUint32(view, offset.value);
    offset.value += 4;
    if (isValid === 1) {
      const hashBytes = new Uint8Array(buffer, offset.value, 16);
      fields.saveDataHash = md5ToHex(hashBytes);
      offset.value += 16;
    }
  }
  if (saveHeaderVersion >= SAVE_HEADER_TYPE.AddedIsCreativeModeEnabled) {
    fields.isCreativeModeEnabled = readUint32(view, offset.value);
    offset.value += 4;
  }

  return { fields, headerByteLength: offset.value };
}

export function headersMatch(
  ours: HeaderFields,
  lib: {
    saveHeaderType: number;
    saveVersion: number;
    buildVersion: number;
    saveName?: string;
    mapName: string;
    sessionName: string;
    playDurationSeconds: number;
    saveIdentifier?: string;
    creativeModeEnabled?: boolean;
    isModdedSave?: number;
    consistencyHashBytes?: { hash?: number[] };
  },
): boolean {
  const libHash =
    lib.consistencyHashBytes?.hash && lib.consistencyHashBytes.hash.length === 16
      ? md5ToHex(new Uint8Array(lib.consistencyHashBytes.hash))
      : undefined;
  return (
    ours.saveHeaderVersion === lib.saveHeaderType &&
    ours.saveVersion === lib.saveVersion &&
    ours.buildVersion === lib.buildVersion &&
    ours.mapName === lib.mapName &&
    ours.sessionName === lib.sessionName &&
    ours.playDurationSeconds === lib.playDurationSeconds &&
    (ours.saveName ?? "") === (lib.saveName ?? "") &&
    (ours.saveIdentifier ?? "") === (lib.saveIdentifier ?? "") &&
    (ours.isCreativeModeEnabled ?? 0) === (lib.creativeModeEnabled ? 1 : 0) &&
    (ours.modFlags ?? 0) === (lib.isModdedSave ?? 0) &&
    (ours.saveDataHash ?? "") === (libHash ?? "")
  );
}