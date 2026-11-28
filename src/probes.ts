import type { SatisfactorySave } from "@etothepii/satisfactory-file-parser";
import type { ProbeResult } from "./types";
type SaveObject = {
  typePath: string;
  instanceName: string;
  properties: Record<string, unknown>;
  specialProperties?: unknown;
  trailingData?: number[];
  transform?: {
    translation: { x: number; y: number; z: number };
    rotation?: { x: number; y: number; z: number; w: number };
  };
};

function allObjects(save: SatisfactorySave): SaveObject[] {
  return Object.values(save.levels).flatMap((level) => level.objects as SaveObject[]);
}

function shortName(typePath: string): string {
  const seg = typePath.split("/").pop() ?? typePath;
  const dot = seg.lastIndexOf(".");
  return dot >= 0 ? seg.slice(dot + 1) : seg;
}

function isProductionBuildable(obj: SaveObject): boolean {
  return (
    obj.typePath.includes("/Buildable/Factory/") &&
  obj.typePath.includes("Build_") &&
    "transform" in obj
  );
}

function propPath(obj: SaveObject, key: string): string | undefined {
  if (key in obj.properties) {
    return `properties.${key}`;
  }
  return undefined;
}

function summarizeProperty(val: unknown): unknown {
  if (val == null || typeof val !== "object") {
    return val;
  }
  const rec = val as Record<string, unknown>;
  if (rec.type === "ObjectProperty" && rec.value && typeof rec.value === "object") {
    return { type: rec.type, pathName: (rec.value as { pathName?: string }).pathName };
  }
  if (rec.type === "FloatProperty") {
    return { type: rec.type, value: rec.value };
  }
  if (rec.type === "StrProperty" || rec.type === "NameProperty") {
    return { type: rec.type, value: rec.value };
  }
  return { type: rec.type, keys: Object.keys(rec).slice(0, 8) };
}

export function collectWarnings(save: SatisfactorySave): {
  rawBytesCount: number;
  trailingDataCount: number;
  topWarningTypes: { type: string; count: number }[];
} {
  const typeCounts = new Map<string, number>();
  let rawBytesCount = 0;
  let trailingDataCount = 0;

  const visit = (node: unknown) => {
    if (node == null || typeof node !== "object") {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }
    const rec = node as Record<string, unknown>;
    if (Array.isArray(rec.rawBytes) && rec.rawBytes.length > 0) {
      rawBytesCount += 1;
      const t = String(rec.type ?? "unknown");
      typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    }
    if (Array.isArray(rec.trailingData) && rec.trailingData.length > 0) {
      trailingDataCount += 1;
    }
    for (const value of Object.values(rec)) {
      visit(value);
    }
  };

  visit(save);
  const topWarningTypes = [...typeCounts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return { rawBytesCount, trailingDataCount, topWarningTypes };
}

export function collectClassAndRecipePaths(save: SatisfactorySave): {
  classPaths: string[];
  recipePaths: string[];
  shortNames: string[];
} {
  const classSet = new Set<string>();
  const recipeSet = new Set<string>();
  for (const obj of allObjects(save)) {
    classSet.add(obj.typePath);
    const recipe = obj.properties.mCurrentRecipe as { value?: { pathName?: string } } | undefined;
    const pathName = recipe?.value?.pathName;
    if (pathName) {
      recipeSet.add(pathName);
    }
  }
  const classPaths = [...classSet].sort();
  const recipePaths = [...recipeSet].sort();
  const shortNames = [...new Set(classPaths.map(shortName))].sort();
  return { classPaths, recipePaths, shortNames };
}

export function runProbes(save: SatisfactorySave, fileName: string): ProbeResult[] {
  const objects = allObjects(save);
  const byInstance = new Map(objects.map((o) => [o.instanceName, o]));
  const results: ProbeResult[] = [];

  const production = objects.filter(isProductionBuildable);
  const byClass: Record<string, number> = {};
  for (const p of production) {
    const sn = shortName(p.typePath);
    byClass[sn] = (byClass[sn] ?? 0) + 1;
  }
  const sampleProd = production.find((p) => p.properties.mCurrentRecipe);
  results.push({
    id: "4a-production",
    status: production.length > 0 ? "found" : "not_found",
    paths: [
      "SaveEntity.typePath",
      "SaveEntity.instanceName",
      "SaveEntity.transform.translation",
      "properties.mCurrentRecipe",
      "properties.mInventoryPotential",
      "properties.mCurrentProductionBoost",
    ],
    example: sampleProd
      ? {
          typePath: sampleProd.typePath,
          instanceName: sampleProd.instanceName,
          position: sampleProd.transform?.translation,
          rotation: sampleProd.transform?.rotation,
          mCurrentRecipe: summarizeProperty(sampleProd.properties.mCurrentRecipe),
          mInventoryPotential: summarizeProperty(sampleProd.properties.mInventoryPotential),
          mCurrentProductionBoost: summarizeProperty(
            sampleProd.properties.mCurrentProductionBoost,
          ),
        }
      : undefined,
    counts: byClass,
  });

  const idPattern = /^Persistent_Level:PersistentLevel\.Build_.*_C_\d+$/;
  const matchingIds = objects.filter((o) => idPattern.test(o.instanceName)).slice(0, 5);
  results.push({
    id: "4b-stable-ids",
    status: matchingIds.length > 0 ? "found" : "partial",
    paths: ["SaveEntity.instanceName"],
    example: matchingIds[0]?.instanceName,
    notes:
      fileName.startsWith("Dunarr")
        ? "Compare Dunarr saves by saveIdentifier in suite export."
        : undefined,
  });

  const connectionObjects = objects.filter(
    (o) =>
      o.instanceName.includes("Conveyor") ||
      o.typePath.includes("Conveyor") ||
      o.typePath.includes("Pipeline") ||
      "mConnectedComponent" in o.properties,
  );
  const withConn = connectionObjects.filter((o) => o.properties.mConnectedComponent);
  let joinExample: unknown;
  const belt = withConn.find((o) => o.typePath.includes("Conveyor"));
  if (belt) {
    const conn = belt.properties.mConnectedComponent as {
      values?: Array<{ properties?: Record<string, unknown> }>;
    };
    const firstRef = conn?.values?.[0] as { properties?: { Connected?: unknown } } | undefined;
    joinExample = {
      belt: belt.instanceName,
      mConnectedComponent: summarizeProperty(belt.properties.mConnectedComponent),
      firstSlot: firstRef ? summarizeProperty(firstRef) : undefined,
    };
  }
  results.push({
    id: "4c-connections",
    status: withConn.length > 0 ? "found" : connectionObjects.length > 0 ? "partial" : "not_found",
    paths: ["properties.mConnectedComponent", "ConveyorAny0", "ConveyorAny1", "Input0", "Output0"],
    example: joinExample,
    counts: { connectionObjects: connectionObjects.length, withMConnected: withConn.length },
  });

  const lightweight = objects.filter((o) => o.typePath.includes("LightweightBuildableSubsystem"));
  results.push({
    id: "4d-lightweight",
    status: lightweight.length > 0 ? "found" : "absent_from_sample",
    paths: ["typePath *LightweightBuildableSubsystem*", "specialProperties"],
    example: lightweight[0]
      ? {
          typePath: lightweight[0].typePath,
          instanceName: lightweight[0].instanceName,
          specialKeys: Object.keys(
            (lightweight[0].specialProperties as object) ?? {},
          ).slice(0, 12),
        }
      : undefined,
    counts: { subsystemObjects: lightweight.length },
  });

  const trainTypes = objects.filter(
    (o) =>
      /Train|Freight|Rail/i.test(o.typePath) ||
      /TrainStation|FreightPlatform/i.test(o.typePath),
  );
  const timetableKeys = new Set<string>();
  for (const t of trainTypes) {
    for (const k of Object.keys(t.properties)) {
      if (/time|stop|schedule|load|unload|filter/i.test(k)) {
        timetableKeys.add(k);
      }
    }
  }
  results.push({
    id: "4e-trains",
    status: trainTypes.length > 0 ? (timetableKeys.size > 0 ? "partial" : "partial") : "absent_from_sample",
    paths: [...timetableKeys].map((k) => `properties.${k}`),
    example: trainTypes[0]
      ? { typePath: trainTypes[0].typePath, sampleProps: Object.keys(trainTypes[0].properties).slice(0, 20) }
      : undefined,
    counts: { trainRelated: trainTypes.length },
  });

  const vehicles = objects.filter(
    (o) =>
      /Drone|Truck/i.test(o.typePath) ||
      /DronePort|TruckStation/i.test(o.typePath),
  );
  results.push({
    id: "4f-drones-trucks",
    status: vehicles.length > 0 ? "partial" : "absent_from_sample",
    paths: ["properties.mAssignedVehicle", "properties.mTargetStation", "properties.mQueue"],
    example: vehicles[0]
      ? {
          typePath: vehicles[0].typePath,
          instanceName: vehicles[0].instanceName,
          props: Object.keys(vehicles[0].properties).filter((k) => /dest|route|station|drone|truck/i.test(k)),
        }
      : undefined,
    counts: { vehicleRelated: vehicles.length },
  });

  const extractors = objects.filter((o) => o.typePath.includes("Extractor") || o.typePath.includes("Miner"));
  let nodeExample: unknown;
  for (const ex of extractors) {
    const purity = propPath(ex, "mExtractableResource") ?? propPath(ex, "mResourceNode");
    if (purity) {
      nodeExample = {
        instanceName: ex.instanceName,
        mExtractableResource: summarizeProperty(ex.properties.mExtractableResource),
        mResourceNode: summarizeProperty(ex.properties.mResourceNode),
      };
      break;
    }
  }
  results.push({
    id: "4g-resource-nodes",
    status: extractors.length > 0 ? (nodeExample ? "found" : "partial") : "absent_from_sample",
    paths: ["properties.mExtractableResource", "properties.mResourceNode", "properties.mPurity"],
    example: nodeExample,
    counts: { extractors: extractors.length },
  });

  const markers = objects.filter(
    (o) =>
      /MapMarker|Ping|Stamp/i.test(o.typePath) ||
      Object.keys(o.properties).some((k) => /marker|stamp|ping/i.test(k)),
  );
  results.push({
    id: "4h-map-markers",
    status: markers.length > 0 ? "found" : "absent_from_sample",
    paths: ["typePath *MapMarker*", "properties.mMarkerTitle", "properties.mLocation"],
    example: markers[0]
      ? {
          typePath: markers[0].typePath,
          instanceName: markers[0].instanceName,
          props: Object.keys(markers[0].properties).slice(0, 15),
        }
      : undefined,
    counts: { markers: markers.length },
  });

  const { shortNames } = collectClassAndRecipePaths(save);
  results.push({
    id: "4i-reference-join",
    status: shortNames.length > 0 ? "found" : "not_found",
    paths: ["SaveEntity.typePath", "properties.mCurrentRecipe.value.pathName"],
    example: { shortNameCount: shortNames.length, sample: shortNames.slice(0, 8) },
  });

  // Resolve one inventory for shard probe
  if (sampleProd?.properties.mInventoryPotential) {
    const invRef = sampleProd.properties.mInventoryPotential as { value?: { pathName?: string } };
    const inv = invRef?.value?.pathName ? byInstance.get(invRef.value.pathName) : undefined;
    if (inv) {
      results.push({
        id: "4a-shards-inventory",
        status: "partial",
        paths: ["properties.mInventoryPotential → inventory.properties.mInventoryStacks"],
        example: {
          inventory: inv.instanceName,
          stackKeys: Object.keys(inv.properties).slice(0, 10),
        },
      });
    }
  }

  return results;
}

export function excerptForProbe(probes: ProbeResult[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of probes) {
    if (p.example !== undefined) {
      out[p.id] = p.example;
    }
  }
  return out;
}

export {
  analyzeBeltGraph,
  analyzeLightweight,
  analyzeMapMarkers,
  analyzeStableIdsPair,
  analyzeTrailingData,
  analyzeTransport,
  runRound2Analysis,
  triageRow,
} from "./round2";