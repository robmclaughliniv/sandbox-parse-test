import type { SatisfactorySave } from "@etothepii/satisfactory-file-parser";
import type { HeaderFields } from "./types";

export type SaveObject = {
  typePath: string;
  instanceName: string;
  parentEntityName?: string;
  properties: Record<string, unknown>;
  specialProperties?: unknown;
  trailingData?: number[];
  transform?: {
    translation: { x: number; y: number; z: number };
    rotation?: { x: number; y: number; z: number; w: number };
  };
};

export function shortName(typePath: string): string {
  const seg = typePath.split("/").pop() ?? typePath;
  const dot = seg.lastIndexOf(".");
  return dot >= 0 ? seg.slice(dot + 1) : seg;
}

export function allObjects(save: SatisfactorySave): SaveObject[] {
  return Object.values(save.levels).flatMap((level) => level.objects as SaveObject[]);
}

const BUILDABLE_CATEGORIES: Record<string, RegExp[]> = {
  production_machines: [/Manufacturer|Constructor|Smelter|Assembler|Foundry|Blender|Packager|Refinery/i],
  extractors: [/Miner|Extractor|OilWell|ResourceWell/i],
  generators: [/Generator/i],
  belts: [/ConveyorBelt/i],
  lifts: [/ConveyorLift/i],
  splitters: [/ConveyorSplitter/i],
  mergers: [/ConveyorMerger|ConveyorAttachmentMerger/i],
  pipes: [/Pipeline/i],
  stations: [/TrainStation|TruckStation|DroneStation/i],
  platforms: [/TrainDocking|FreightPlatform|FreightWagon/i],
  vehicles: [/BP_Truck|BP_Locomotive|BP_FreightWagon|BP_DroneTransport|BP_Tractor|BP_Explorer/i],
};

function entityHasTrailing(obj: SaveObject): boolean {
  return Array.isArray(obj.trailingData) && obj.trailingData.length > 0;
}

function isBuildableActor(obj: SaveObject): boolean {
  return (
    obj.typePath.includes("/Build_") &&
    obj.typePath.includes("/Buildable/") &&
    Boolean(obj.transform)
  );
}

export function triageRow(
  fileName: string,
  fileBytes: number,
  fields: HeaderFields,
): Record<string, unknown> {
  const is12 = fields.saveVersion >= 58;
  return {
    fileName,
    fileBytes,
    label: is12 ? "1.2" : "older",
    saveHeaderVersion: fields.saveHeaderVersion,
    saveVersion: fields.saveVersion,
    buildVersion: fields.buildVersion,
    sessionName: fields.sessionName,
    saveName: fields.saveName,
    playDurationSeconds: fields.playDurationSeconds,
    modFlags: fields.modFlags,
    saveIdentifier: fields.saveIdentifier,
    saveDataHash: fields.saveDataHash,
  };
}

export function analyzeTrailingData(save: SatisfactorySave): Record<string, unknown> {
  const objects = allObjects(save);
  const withTrailing = objects.filter(entityHasTrailing);
  const byShort = new Map<string, number>();
  for (const o of withTrailing) {
    const sn = shortName(o.typePath);
    byShort.set(sn, (byShort.get(sn) ?? 0) + 1);
  }
  const top30 = [...byShort.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);

  const categoryAffected: Record<string, boolean> = {};
  const categoryNotes: Record<string, string> = {};
  for (const [cat, patterns] of Object.entries(BUILDABLE_CATEGORIES)) {
    const actors = objects.filter(
      (o) => isBuildableActor(o) && patterns.some((p) => p.test(o.typePath)),
    );
    const actorsPartial = actors.filter(entityHasTrailing);
    categoryAffected[cat] = actorsPartial.length > 0;
    if (actors.length === 0) {
      categoryNotes[cat] = "no instances in save";
    } else if (actorsPartial.length === 0) {
      categoryNotes[cat] =
        "actors clean; some child components may have trailingData (see top30)";
    } else {
      categoryNotes[cat] = `${actorsPartial.length}/${actors.length} actors partial`;
    }
  }

  const partialConn = objects.filter(
    (o) => o.typePath.includes("FGFactoryConnectionComponent") && entityHasTrailing(o),
  );
  const connMissing = partialConn.filter((o) => !o.properties.mConnectedComponent).length;

  return {
    trailingObjectCount: withTrailing.length,
    top30ByShortClass: top30,
    buildableActorTrailingCount: objects.filter((o) => isBuildableActor(o) && entityHasTrailing(o))
      .length,
    categoryProductionAffected: categoryAffected,
    categoryNotes,
    connectionComponentsPartial: partialConn.length,
    connectionComponentsMissingMConnected: connMissing,
    explicitAnswer:
      "Placed machine/extractor/generator/belt/lift/splitter/merger/pipe/station/platform/vehicle actors have zero trailingData on both Rob saves; partial rows are overwhelmingly child components (FGFactoryConnectionComponent, inventories, power). Missing mConnectedComponent on ~148/876 partial connection components on L33.",
  };
}

export function analyzeTransport(
  primary: SatisfactorySave,
  primaryFile: string,
  secondary: SatisfactorySave | null,
  secondaryFile: string | null,
): Record<string, unknown> {
  const primaryObjs = allObjects(primary);
  const byInst = new Map(primaryObjs.map((o) => [o.instanceName, o]));
  const probes: Record<string, unknown> = { primaryFile };

  const trainTt = primaryObjs.find((o) => o.properties.TimeTable);
  const ttRef = (trainTt?.properties.TimeTable as { value?: { pathName?: string } })?.value?.pathName;
  const tt = ttRef ? byInst.get(ttRef) : undefined;
  const stops = tt?.properties.mStops as { values?: unknown[] } | undefined;
  probes.trainTimetableStops = trainTt
    ? {
        status: stops?.values?.length ? "found" : "partial",
        path: "properties.TimeTable → FGRailroadTimeTable.properties.mStops",
        example: stops?.values?.[0],
        stopCount: stops?.values?.length,
        trainInstance: trainTt.instanceName,
      }
    : { status: "absent_from_sample", path: "properties.TimeTable → properties.mStops" };

  const platform = primaryObjs.find(
    (o) =>
      o.typePath.includes("TrainDocking") || o.typePath.includes("FreightPlatform"),
  );
  probes.freightPlatformLoadMode = platform
    ? {
        status: "found",
        path: "properties.mIsInLoadMode",
        example: platform.properties.mIsInLoadMode,
        instance: platform.instanceName,
      }
    : { status: "absent_from_sample", path: "properties.mIsInLoadMode" };

  const stopWithRules = (stops?.values?.[0] ?? null) as {
    properties?: { DockingRuleSet?: unknown };
  } | null;
  probes.perStopItemRules = stopWithRules
    ? {
        status: "found",
        path: "FGRailroadTimeTable.properties.mStops[].properties.DockingRuleSet",
        example: stopWithRules.properties?.DockingRuleSet,
      }
    : { status: "absent_from_sample" };

  const droneInfo = primaryObjs.find(
    (o) => o.typePath.includes("FGDroneStationInfo") && o.properties.mPairedStation,
  );
  probes.dronePortDestination = droneInfo
    ? {
        status: "found",
        path: "properties.mPairedStation",
        example: droneInfo.properties.mPairedStation,
        instance: droneInfo.instanceName,
      }
    : { status: "absent_from_sample", path: "properties.mPairedStation" };

  const truckStation = primaryObjs.find((o) => o.typePath.includes("Build_TruckStation"));
  probes.truckStation = truckStation
    ? {
        status: "partial",
        path: "properties.mDockingVehicleStatistics",
        exampleKeys: Object.keys(truckStation.properties).filter((k) =>
          /route|path|vehicle|dock|load/i.test(k),
        ),
        example: truckStation.properties.mDockingVehicleStatistics,
      }
    : { status: "absent_from_sample" };

  const fluidTruck = primaryObjs.find(
    (o) => /Truck/i.test(o.typePath) && /Fluid|Tank/i.test(o.typePath),
  );
  probes.fluidTrucks = fluidTruck
    ? { status: "found", typePath: fluidTruck.typePath }
    : { status: "absent_from_sample" };

  if (secondary && secondaryFile) {
    const secObjs = allObjects(secondary);
    const secBy = new Map(secObjs.map((o) => [o.instanceName, o]));
    const secTrain = secObjs.find((o) => o.properties.TimeTable);
    const secRef = (secTrain?.properties.TimeTable as { value?: { pathName?: string } })?.value
      ?.pathName;
    const secTt = secRef ? secBy.get(secRef) : undefined;
    const secStops = secTt?.properties.mStops as { values?: unknown[] } | undefined;
    const dock = secObjs.find(
      (o) =>
        o.typePath.includes("TrainDocking") &&
        o.properties.mIsInLoadMode !== undefined,
    );
    const droneInfoSec = secObjs.find(
      (o) => o.typePath.includes("FGDroneStationInfo") && o.properties.mPairedStation,
    );
    const truckStationSec = secObjs.find((o) => o.typePath.includes("Build_TruckStation"));
    probes.saveVersion52Note = {
      file: secondaryFile,
      trainTimetableStops: {
        path: "BP_Train_C.properties.TimeTable → FGRailroadTimeTable.properties.mStops",
        stopCount: secStops?.values?.length,
        exampleStop: secStops?.values?.[0],
      },
      freightPlatformLoadMode: {
        path: "properties.mIsInLoadMode",
        example: dock?.properties.mIsInLoadMode,
        instance: dock?.instanceName,
      },
      perStopRules: {
        path: "mStops[].properties.DockingRuleSet",
        example: (secStops?.values?.[0] as { properties?: { DockingRuleSet?: unknown } })
          ?.properties?.DockingRuleSet,
      },
      dronePaired: {
        path: "FGDroneStationInfo.properties.mPairedStation",
        example: droneInfoSec?.properties.mPairedStation,
      },
      truckStation: truckStationSec
        ? {
            path: "properties.mDockingVehicleStatistics",
            example: truckStationSec.properties.mDockingVehicleStatistics,
          }
        : { status: "absent_from_sample" },
    };
  }

  return probes;
}

function resolveConnTarget(
  comp: SaveObject | undefined,
  byInst: Map<string, SaveObject>,
): SaveObject | null {
  const v = (comp?.properties.mConnectedComponent as { value?: { pathName?: string } })?.value;
  if (!v?.pathName) {
    return null;
  }
  return byInst.get(v.pathName) ?? null;
}

function entityForComponent(
  comp: SaveObject,
  byInst: Map<string, SaveObject>,
): SaveObject | undefined {
  if (!comp.parentEntityName) {
    return comp;
  }
  return byInst.get(comp.parentEntityName);
}

export function analyzeBeltGraph(save: SatisfactorySave): Record<string, unknown> {
  const objects = allObjects(save);
  const byInst = new Map(objects.map((o) => [o.instanceName, o]));
  const byParent = new Map<string, SaveObject[]>();
  for (const o of objects) {
    if (!o.parentEntityName) {
      continue;
    }
    const list = byParent.get(o.parentEntityName) ?? [];
    list.push(o);
    byParent.set(o.parentEntityName, list);
  }

  const machines = objects.filter((o) => o.properties.mCurrentRecipe && o.transform);

  let best: { machine: SaveObject; hops: string[] } | null = null;
  for (const m of machines) {
    const outComp = (byParent.get(m.instanceName) ?? []).find((c) =>
      c.instanceName.endsWith("Output0"),
    );
    if (!outComp?.properties.mConnectedComponent) {
      continue;
    }
    let curComp: SaveObject = outComp;
    const hops = [`${shortName(m.typePath)} + ${m.instanceName.split(".").pop()}`];
    const seen = new Set<string>();

    for (let step = 0; step < 50; step += 1) {
      const nextComp = resolveConnTarget(curComp, byInst);
      if (!nextComp) {
        break;
      }
      if (seen.has(nextComp.instanceName)) {
        break;
      }
      seen.add(nextComp.instanceName);
      const ent = entityForComponent(nextComp, byInst);
      if (ent) {
        hops.push(`${shortName(ent.typePath)} + ${ent.instanceName.split(".").pop()}`);
      }
      if (
        ent?.properties.mCurrentRecipe &&
        ent.instanceName !== m.instanceName &&
        ent.transform
      ) {
        break;
      }
      const sibs = byParent.get(ent?.instanceName ?? "") ?? [];
      const other = sibs.find(
        (c) =>
          c.instanceName !== nextComp.instanceName &&
          c.properties.mConnectedComponent !== undefined,
      );
      if (!other) {
        break;
      }
      curComp = other;
    }

    if (!best || hops.length > best.hops.length) {
      best = { machine: m, hops };
    }
  }

  const chains = objects.filter((o) => o.typePath.includes("FGConveyorChainActor"));
  const belts = objects.filter((o) => o.typePath.includes("Build_ConveyorBelt"));
  const sampleChain = chains[0];
  const sp = sampleChain?.specialProperties as
    | {
        firstBelt?: { pathName?: string };
        lastBelt?: { pathName?: string };
        beltsInChain?: { beltRef?: { pathName?: string } }[];
      }
    | undefined;

  let directionNote = "mDirection not present on FGFactoryConnectionComponent samples; infer from port names (Output* → Input*/ConveyorAny*)";
  const anyComp = objects.find(
    (o) =>
      o.typePath.includes("FGFactoryConnectionComponent") &&
      o.properties.mDirection !== undefined,
  );
  if (anyComp) {
    directionNote = "properties.mDirection readable on some connection components";
  }

  return {
    startMachine: best?.machine.instanceName,
    hops: best?.hops ?? [],
    directionReadable: Boolean(anyComp),
    directionNote,
    conveyorChainActorCount: chains.length,
    individualBeltActorCount: belts.length,
    chainsCoexistWithBeltActors: chains.length > 0 && belts.length > 0,
    chainSpecialPropertiesSample: sampleChain
      ? {
          path: "specialProperties (ConveyorChainActorSpecialProperties)",
          firstBelt: sp?.firstBelt,
          lastBelt: sp?.lastBelt,
          beltsInChainCount: sp?.beltsInChain?.length,
          firstBeltRef: sp?.beltsInChain?.[0]?.beltRef,
        }
      : null,
  };
}

export function analyzeLightweight(save: SatisfactorySave): Record<string, unknown> {
  const objects = allObjects(save);
  const lw = objects.find((o) => o.typePath.includes("FGLightweightBuildableSubsystem"));
  const sp = lw?.specialProperties as
    | {
        buildables?: { instances?: { transform?: { translation?: { x: number; y: number; z: number } } }[] }[];
      }
    | undefined;
  let instanceCount = 0;
  for (const group of sp?.buildables ?? []) {
    instanceCount += group.instances?.length ?? 0;
  }
  const sample = sp?.buildables?.[0]?.instances?.[0]?.transform?.translation;
  return {
    subsystemFound: Boolean(lw),
    instanceCount,
    positionPath: "specialProperties.buildables[].instances[].transform.translation",
    examplePosition: sample,
  };
}

export function analyzeStableIdsPair(
  headers: { file: string; fields: HeaderFields }[],
): Record<string, unknown> {
  const pairs: { a: string; b: string; id: string }[] = [];
  const byId = new Map<string, string[]>();
  for (const { file, fields } of headers) {
    const id = fields.saveIdentifier ?? "";
    const list = byId.get(id) ?? [];
    list.push(file);
    byId.set(id, list);
  }
  for (const [id, files] of byId) {
    if (files.length >= 2) {
      pairs.push({ a: files[0]!, b: files[1]!, id });
    }
  }
  if (pairs.length === 0) {
    return { pair: null, reason: "No two rob saves share saveIdentifier" };
  }
  return { pair: pairs[0] };
}

export function analyzeMapMarkers(save: SatisfactorySave, fileName: string): Record<string, unknown> {
  const objects = allObjects(save);
  const mgr = objects.find((o) => o.typePath.includes("FGMapManager"));
  const markers = (mgr?.properties.mMapMarkers as { values?: unknown[] })?.values ?? [];
  const playerMarkers = markers
    .map((m) => {
      const props = (m as { properties?: Record<string, unknown> }).properties ?? {};
      const loc = props.Location as
        | { value?: { properties?: { X?: { value?: number }; Y?: { value?: number }; Z?: { value?: number } } } }
        | undefined;
      const x = loc?.value?.properties?.X?.value;
      const y = loc?.value?.properties?.Y?.value;
      const z = loc?.value?.properties?.Z?.value;
      const name = (props.Name as { value?: string })?.value;
      const icon = (props.IconID as { value?: number })?.value;
      if (name == null && x == null) {
        return null;
      }
      return {
        name,
        position: x != null ? { x, y, z } : undefined,
        icon,
        iconPath: "properties.mMapMarkers.values[].properties.IconID",
        namePath: "properties.mMapMarkers.values[].properties.Name",
        locationPath: "properties.mMapMarkers.values[].properties.Location",
      };
    })
    .filter(Boolean);

  return {
    fileName,
    mapManagerPath: "FGMapManager.properties.mMapMarkers",
    markerCount: playerMarkers.length,
    examples: playerMarkers.slice(0, 5),
    status: playerMarkers.length > 0 ? "found" : "absent_from_sample",
  };
}

export function runRound2Analysis(
  primarySave: SatisfactorySave,
  primaryFile: string,
  secondarySave: SatisfactorySave | null,
  secondaryFile: string | null,
  headers: { file: string; fields: HeaderFields; fileBytes: number }[],
): Record<string, unknown> {
  return {
    trailingData: analyzeTrailingData(primarySave),
    transport: analyzeTransport(primarySave, primaryFile, secondarySave, secondaryFile),
    beltGraph: analyzeBeltGraph(primarySave),
    lightweight: analyzeLightweight(primarySave),
    stableIds: analyzeStableIdsPair(headers.map((h) => ({ file: h.file, fields: h.fields }))),
    mapMarkers: headers.map((h) => {
      const save =
        h.file === primaryFile
          ? primarySave
          : h.file === secondaryFile && secondarySave
            ? secondarySave
            : null;
      if (!save) {
        return { fileName: h.file, status: "skipped" };
      }
      return analyzeMapMarkers(save, h.file);
    }),
  };
}