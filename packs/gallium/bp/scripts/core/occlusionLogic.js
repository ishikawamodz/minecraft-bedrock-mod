// Pure occlusion-culling logic and Helio-G99 ray-budget helpers for Gallium (ishiga:).
// Occlusion-lease & farm pile culling design (co-authored with TheDemonTuan).

export const CULLABLE_ENTITY_NAMES = Object.freeze([
  "allay",
  "armadillo",
  "armor_stand",
  "axolotl",
  "bat",
  "bee",
  "blaze",
  "bogged",
  "breeze",
  "camel",
  "camel_husk",
  "cat",
  "cave_spider",
  "chest_minecart",
  "chicken",
  "cod",
  "command_block_minecart",
  "copper_golem",
  "cow",
  "creaking",
  "creeper",
  "dolphin",
  "donkey",
  "drowned",
  "enderman",
  "endermite",
  "evocation_illager",
  "fox",
  "frog",
  "frostbite",
  "ghast",
  "glow_squid",
  "goat",
  "guardian",
  "happy_ghast",
  "hoglin",
  "hopper_minecart",
  "horse",
  "husk",
  "iron_golem",
  "llama",
  "magma_cube",
  "minecart",
  "mooshroom",
  "mule",
  "nautilus",
  "ocelot",
  "panda",
  "parched",
  "parrot",
  "phantom",
  "pig",
  "piglin",
  "piglin_brute",
  "pillager",
  "polar_bear",
  "pufferfish",
  "rabbit",
  "ravager",
  "salmon",
  "sheep",
  "shulker",
  "silverfish",
  "skeleton",
  "skeleton_horse",
  "slime",
  "sniffer",
  "snow_golem",
  "spider",
  "squid",
  "stray",
  "strider",
  "sulfur_cube",
  "tadpole",
  "tnt_minecart",
  "trader_llama",
  "tropicalfish",
  "turtle",
  "vex",
  "villager",
  "villager_v2",
  "vindicator",
  "wandering_trader",
  "witch",
  "wither_skeleton",
  "wolf",
  "zoglin",
  "zombie",
  "zombie_horse",
  "zombie_nautilus",
  "zombie_pigman",
  "zombie_villager",
  "zombie_villager_v2",
]);

export const CULLABLE_ENTITY_IDS = new Set(CULLABLE_ENTITY_NAMES.map((name) => `minecraft:${name}`));

export const GATHER_EXCLUDE_TYPES = Object.freeze([
  "minecraft:player",
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
]);

export const NEAR = 8;
export const FAR = 64;
export const FEW = 8;
export const FACES = 12;
export const CLOSE = 6.0;
export const CROWD = 0;
export const DEFAULT_CROWD_CAP = 0;
export const CROWD_MIN_CAP = 20;
export const CROWD_MAX_CAP = 200;
export const CROWD_PRESETS = Object.freeze([0, 70, 40]);
export const CROWD_HYSTERESIS_HALF_BAND = 2;
export const CROWD_PLAYER_HIT_EXEMPT_TICKS = 100;
export const CROWD_DIST_BUCKET_EDGES = Object.freeze([
  8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 84, 100, 128,
]);
export const MIN_RAYS = 12;
export const MAX_RAYS = 48;
export const INITIAL_RAYS = 32;
export const TARGET_MS_PER_TICK = 1.5;
export const LEASE_TICKS = 60;
export const RENEW_TICKS = 24;
export const GRACE_TICKS = 8;
export const BARE_REVEAL_TICKS = 30;
export const WIDER = 0.15;
export const LEAD = 5;
export const SPAN = 1.1;
export const GRID = 240;
export const ANGLE_STEP = (2 * Math.PI) / GRID;
export const CONE_COS = Math.cos((75 * Math.PI) / 180);
export const TURN_COS = Math.cos((8 * Math.PI) / 180);
export const MAX_TRANSPARENT_STEPS = 3;
export const MAX_AFRESH_CHECKS = 4;
export const GATHER_INTERVAL_TICKS = 20;
export const BACK_CACHE_POS_EPS = 0.05;
export const BACK_CACHE_DIR_DOT = 0.995;
export const DEFAULT_HOLD_TICKS = 200;
export const MAX_HOLD_TICKS = 72000;
export const MAX_WALL_CACHE_ENTRIES = 192;
export const SPECTATOR_RECONCILE_TICKS = 40;
export const MAX_RAY_MAX_DISTANCE = 128;
export const PORTAL_SPAWN_INVALIDATION_RADIUS = 24;

const CLEAR_BLOCK_REGEX =
  /glass|leaves|door|bars|grate|fence|_wall$|stairs|slab|carpet|rail|repeater|comparator|pressure_plate|button|torch|sapling|fern|flower|mushroom|seagrass|vine|spawner|vault|beacon|slime|honey_block|scaffold|chain|roots|azalea|dripleaf|chorus|cactus|hopper|cauldron|brewing|campfire|(?<!sea_|_o_)lantern|anvil|bell|lectern|grindstone|stonecutter|enchanting|conduit|rod|barrier|structure_void|light_block|border|invisible|allow|deny|piston|moving|skull|head|bed$|chest|(?<!book)shelf|frame|cake|egg|candle|pot$|sensor|shrieker|bamboo|coral|pickle|sign|banner|golem|heart|daylight_detector|^minecraft:(ice|frosted_ice|web|air|unknown|farmland|grass_path|dirt_path|wheat|carrots|potatoes|beetroot|sweet_berry_bush|sugar_cane|snow_layer|composter|barrel|ladder|soul_sand|mud|lever|redstone_wire|tallgrass|short_grass|dandelion|poppy|kelp|lily_pad|nether_wart|cocoa|tripwire|string|glow_lichen|sculk_vein|pink_petals|leaf_litter|wildflowers)$/;

const seeThroughCache = new Map();

export function isSeeThroughBlock(typeId) {
  if (typeof typeId !== "string" || typeId.length === 0) {
    return true;
  }
  let cached = seeThroughCache.get(typeId);
  if (cached === undefined) {
    cached = !typeId.startsWith("minecraft:") || CLEAR_BLOCK_REGEX.test(typeId);
    seeThroughCache.set(typeId, cached);
  }
  return cached;
}

export function distSq3(ax, ay, az, bx, by, bz) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

export function dist3(ax, ay, az, bx, by, bz) {
  return Math.hypot(ax - bx, ay - by, az - bz);
}

export function vecAdd(a, b, k = 1) {
  return { x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k };
}

export function vecSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vecLen(a) {
  return Math.hypot(a.x, a.y, a.z);
}

export function vecDot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Clamps hide distance to a valid lease animation bucket in [5, 80] (step 5).
 *
 * @param {number} distance
 * @returns {number}
 */
export function clampHideBucket(distance) {
  if (typeof distance !== "number" || !Number.isFinite(distance)) {
    return 5;
  }
  const rounded = Math.round(distance / 5) * 5;
  return Math.min(80, Math.max(5, rounded));
}

/**
 * Resolves the RP lease animation identifier for hiding or revealing an entity.
 *
 * @param {number | false} hideDistance
 * @returns {string}
 */
export function getLeaseAnimationName(hideDistance) {
  if (!hideDistance) {
    return "animation.ishiga.show";
  }
  return `animation.ishiga.hide_${clampHideBucket(hideDistance)}`;
}

/**
 * Clamps getBlockFromRay maxDistance to an integer in [1, MAX_RAY_MAX_DISTANCE]
 * (Bedrock 26.70 floors maxDistance and enforces an upper bound).
 *
 * @param {number} rawDistance
 * @returns {number}
 */
export function clampRayMaxDistance(rawDistance) {
  if (typeof rawDistance !== "number" || !Number.isFinite(rawDistance)) {
    return 1;
  }
  return Math.min(MAX_RAY_MAX_DISTANCE, Math.max(1, Math.ceil(rawDistance)));
}

/**
 * Computes the next adaptive ray budget per tick within [MIN_RAYS, MAX_RAYS]
 * targeting <= 1.5 ms/tick and throttling down toward MIN_RAYS under lag.
 *
 * @param {number} currentRays
 * @param {number} avgMsPerTick
 * @param {boolean} isWorldLagging
 * @returns {number}
 */
export function computeNextRayBudget(currentRays, avgMsPerTick, isWorldLagging) {
  const base = Number.isFinite(currentRays) ? currentRays : INITIAL_RAYS;
  const threshold = isWorldLagging ? 0.75 : TARGET_MS_PER_TICK;
  const next = isWorldLagging || avgMsPerTick > threshold ? base * 0.8 : base + 4;
  return Math.min(MAX_RAYS, Math.max(MIN_RAYS, Math.round(next)));
}

/**
 * Returns true when the cached back-camera spot can be reused without re-raycasting.
 *
 * @param {{ x: number, y: number, z: number } | null} prevEye
 * @param {{ x: number, y: number, z: number } | null} prevDir
 * @param {{ x: number, y: number, z: number }} curEye
 * @param {{ x: number, y: number, z: number }} curDir
 * @returns {boolean}
 */
export function canReuseBackCameraSpot(prevEye, prevDir, curEye, curDir) {
  if (!prevEye || !prevDir) {
    return false;
  }
  if (
    distSq3(curEye.x, curEye.y, curEye.z, prevEye.x, prevEye.y, prevEye.z) >
    BACK_CACHE_POS_EPS * BACK_CACHE_POS_EPS
  ) {
    return false;
  }
  return vecDot(curDir, prevDir) >= BACK_CACHE_DIR_DOT;
}

/**
 * Parses and clamps a cutscene hold duration from scriptevent `ishiga:hold <ticks>`.
 *
 * @param {string} message
 * @returns {number}
 */
export function parseHoldTicks(message) {
  const raw = Number(typeof message === "string" ? message.trim() : message);
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_HOLD_TICKS;
  }
  return Math.min(MAX_HOLD_TICKS, Math.max(1, Math.round(raw)));
}

/**
 * Power-of-two angular grid spacing at distance `far`.
 *
 * @param {number} far
 * @returns {number}
 */
export function computeApartStep(far) {
  let k = 1;
  while (k < 32 && k * 2 * far * ANGLE_STEP <= SPAN) {
    k *= 2;
  }
  return k;
}

/**
 * Computes a visual-identity key for farm pile culling so only
 * mobs of the same type, size, variant, and color stand in for each other.
 *
 * @param {{ typeId: string, getComponent?: (id: string) => { value?: unknown } | undefined }} entity
 * @param {{ y: number }} bodyExtent
 * @returns {string}
 */
export function computeLooksKey(entity, bodyExtent) {
  const readVal = (comp) => {
    try {
      return entity.getComponent?.(`minecraft:${comp}`)?.value ?? "";
    } catch {
      return "";
    }
  };
  return `${entity.typeId} ${Math.round(bodyExtent.y * 10)} ${readVal("variant")} ${readVal("color")}`;
}

/**
 * Farm pile culling (`FACES = 12`): when more than `faces`
 * visually identical mobs are packed onto one spot, keeps at least `faces`
 * drawn (covering every 45-degree facing direction) with hysteresis (`+4`)
 * so mobs never flicker in and out of the heap.
 *
 * @param {Array<{
 *   looks: string,
 *   at: { x: number, y: number, z: number },
 *   body: { x: number, y: number, z: number },
 *   pile: boolean,
 *   due: number,
 *   keep?: boolean,
 *   e: { isValid: boolean, getRotation: () => { y: number } },
 *   spot?: { all: number, drawn: number, ways: Uint8Array }
 * }>} list
 * @param {number} [faces=FACES]
 */
export function assignPileCulling(list, faces = FACES) {
  const spots = new Map();
  for (const m of list) {
    const b = Math.max(0.5, m.body.x * 1.6);
    const hy = Math.max(0.25, m.body.y * 2);
    const key = `${m.looks} ${Math.floor(m.at.x / b)} ${Math.floor(m.at.y / hy)} ${Math.floor(m.at.z / b)}`;
    let spot = spots.get(key);
    if (!spot) {
      spot = { all: 0, drawn: 0, ways: new Uint8Array(8) };
      spots.set(key, spot);
    }
    m.spot = spot;
    spot.all += 1;
  }

  for (const pass of [false, true]) {
    for (const m of list) {
      const g = m.spot;
      if (g.all <= faces || m.pile !== pass || !m.e.isValid || m.keep) {
        if (m.pile && (g.all <= faces || m.keep)) {
          m.pile = false;
          m.due = 0;
        }
        continue;
      }
      let rotY = 0;
      try {
        rotY = m.e.getRotation().y;
      } catch {
        rotY = 0;
      }
      const way = Math.round(rotY / 45) & 7;
      m.pile = g.ways[way] > 0 && g.drawn >= faces + (pass ? 0 : 4);
      if (m.pile !== pass) {
        m.due = 0;
      }
      if (!m.pile) {
        g.drawn += 1;
        g.ways[way] += 1;
      }
    }
  }
}

const CROWD_BUCKET_COUNT = CROWD_DIST_BUCKET_EDGES.length;
const crowdBuckets = new Uint16Array(CROWD_BUCKET_COUNT);

/**
 * Validates and normalizes a runtime crowd cap value.
 * Accepts integer 0 (disabled) or integers in [CROWD_MIN_CAP, CROWD_MAX_CAP].
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
export function normalizeCrowdCap(raw) {
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return null;
  }
  if (raw === 0) {
    return 0;
  }
  if (raw >= CROWD_MIN_CAP && raw <= CROWD_MAX_CAP) {
    return raw;
  }
  return null;
}

/**
 * O(N) 16-bucket distance-histogram crowd cap with +-2 block hysteresis.
 * Zero Array.prototype.sort() calls and zero per-mob heap allocations.
 *
 * Strictly exempts named mobs (`keep`), ridden/leashed mobs (`exempt`),
 * recently player-hit mobs (`now <= bare`), close mobs (`dist < NEAR`),
 * and piled mobs (`pile`, already handled by FACES=12).
 *
 * @param {Array<{
 *   at: { x: number, y: number, z: number },
 *   pile: boolean,
 *   over: boolean,
 *   due: number,
 *   bare?: number,
 *   keep?: boolean,
 *   exempt?: boolean,
 *   _crowdDist?: number,
 * }>} list
 * @param {{ x: number, y: number, z: number }} eye
 * @param {number} cap
 * @param {number} now
 * @returns {{ active: boolean, cutoff: number, overCount: number }}
 */
export function assignCrowdCap(list, eye, cap, now) {
  if (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0) {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.over) {
        m.over = false;
        m.due = 0;
      }
    }
    return { active: false, cutoff: Infinity, overCount: 0 };
  }

  crowdBuckets.fill(0);
  const lastBucket = CROWD_BUCKET_COUNT - 1;
  const ex = eye.x;
  const ey = eye.y;
  const ez = eye.z;

  // Pass 1: compute Euclidean distances and populate 16-bucket histogram
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.pile) {
      if (m.over) {
        m.over = false;
        m.due = 0;
      }
      continue;
    }
    const d = Math.hypot(m.at.x - ex, m.at.y - ey, m.at.z - ez);
    m._crowdDist = d;
    let b = lastBucket;
    for (let k = 0; k < CROWD_BUCKET_COUNT; k++) {
      if (d <= CROWD_DIST_BUCKET_EDGES[k]) {
        b = k;
        break;
      }
    }
    crowdBuckets[b] += 1;
  }

  // Find first bucket where cumulative visible non-piled count exceeds cap
  let cumulative = 0;
  let cutoff = Infinity;
  for (let b = 0; b < CROWD_BUCKET_COUNT; b++) {
    cumulative += crowdBuckets[b];
    if (cumulative > cap) {
      cutoff = CROWD_DIST_BUCKET_EDGES[b];
      break;
    }
  }

  // Pass 2: assign mob.over with +-2 block hysteresis and strict exemptions
  let overCount = 0;
  const hideThreshold = cutoff + CROWD_HYSTERESIS_HALF_BAND;
  const revealThreshold = cutoff - CROWD_HYSTERESIS_HALF_BAND;

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.pile) {
      continue;
    }
    const d = m._crowdDist ?? 0;
    const isExempt =
      m.keep === true ||
      m.exempt === true ||
      now <= (m.bare ?? 0) ||
      d < NEAR;
    if (isExempt) {
      if (m.over) {
        m.over = false;
        m.due = 0;
      }
      continue;
    }

    const wasOver = m.over === true;
    let nextOver = wasOver;
    if (cutoff === Infinity) {
      nextOver = false;
    } else if (wasOver) {
      if (d < revealThreshold) {
        nextOver = false;
      }
    } else if (d > hideThreshold) {
      nextOver = true;
    }

    if (nextOver !== wasOver) {
      m.over = nextOver;
      m.due = 0;
    }
    if (nextOver) {
      overCount += 1;
    }
  }

  return { active: true, cutoff, overCount };
}

/**
 * Casts a ray from `from` along `way`, penetrating up to MAX_TRANSPARENT_STEPS (3)
 * see-through blocks and clamping `maxDistance` to >= 1.
 * Returns distance to the first opaque block, or Infinity if clear.
 *
 * @param {{ getBlockFromRay: Function }} dim
 * @param {{ x: number, y: number, z: number }} from
 * @param {{ x: number, y: number, z: number }} way
 * @param {{ left: number }} budget
 * @returns {number}
 */
export function castTransparentRay(dim, from, way, budget) {
  const far = vecLen(way);
  if (far <= 1e-6) {
    return Infinity;
  }
  const dir = { x: way.x / far, y: way.y / far, z: way.z / far };
  const crossed = (Math.abs(way.x) + Math.abs(way.y) + Math.abs(way.z)) / far;
  let gone = 0;

  for (let i = 0; i < MAX_TRANSPARENT_STEPS; i++) {
    budget.left -= 1;
    const maxDistance = clampRayMaxDistance((far - gone) * crossed + 2);
    let hit;
    try {
      hit = dim.getBlockFromRay(vecAdd(from, dir, gone), dir, {
        maxDistance,
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      });
    } catch {
      return Infinity;
    }
    if (!hit) {
      return Infinity;
    }

    const b = hit.block.location;
    let enter = gone;
    let leave = Infinity;
    for (const axis of ["x", "y", "z"]) {
      if (!dir[axis]) {
        continue;
      }
      const one = (b[axis] - from[axis]) / dir[axis];
      const other = (b[axis] + 1 - from[axis]) / dir[axis];
      enter = Math.max(enter, Math.min(one, other));
      leave = Math.min(leave, Math.max(one, other));
    }

    if (enter >= far) {
      break;
    }
    if (!isSeeThroughBlock(hit.block.typeId)) {
      return enter;
    }
    gone = Math.max(gone, leave) + 0.01;
    if (gone >= far) {
      break;
    }
  }

  return Infinity;
}

/**
 * O(1) idle guard for the tick loop: returns false immediately with
 * zero allocations or raycasts when no players are online.
 *
 * @param {readonly unknown[]} players
 * @param {() => void} onActive
 * @returns {boolean}
 */
export function runIfPlayersOnline(players, onActive) {
  if (!players || players.length === 0) {
    return false;
  }
  onActive();
  return true;
}

/**
 * Case-insensitive check for Spectator game mode (matches GameMode.Spectator in @minecraft/server 2.6.0).
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isSpectatorGameMode(gameMode) {
  return typeof gameMode === "string" && gameMode.toLowerCase() === "spectator";
}
