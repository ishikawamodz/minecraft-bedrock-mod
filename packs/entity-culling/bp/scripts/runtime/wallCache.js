// Bounded per-view wall ray cache for Entity Culling (ishiec:).
// Uses scalar distance checks (zero temporary vector allocations on hits/rechecks)
// and enforces MAX_WALL_CACHE_ENTRIES (192) oldest-first eviction.

import {
  ANGLE_STEP,
  FAR,
  GRID,
  MAX_WALL_CACHE_ENTRIES,
  castTransparentRay,
  dist3,
} from "../core/occlusionLogic.js";

export class WallCache {
  constructor(maxEntries = MAX_WALL_CACHE_ENTRIES) {
    this.at = null;
    this.slack = 0;
    this.walls = new Map();
    this.hits = 0;
    this.misses = 0;
    this.maxEntries = maxEntries;
  }

  castWallRay(dim, key, now, budget) {
    const yaw = (key >> 8) * ANGLE_STEP;
    const pitch = ((key & 255) - 128) * ANGLE_STEP;
    const flat = Math.cos(pitch) * (FAR + 2);
    const entry = {
      far: castTransparentRay(
        dim,
        this.at,
        {
          x: Math.sin(yaw) * flat,
          y: Math.sin(pitch) * (FAR + 2),
          z: Math.cos(yaw) * flat,
        },
        budget,
      ),
      from: this.at,
      at: now,
      used: now,
    };

    if (this.walls.has(key)) {
      this.walls.delete(key);
    } else if (this.walls.size >= this.maxEntries) {
      const oldestKey = this.walls.keys().next().value;
      if (oldestKey !== undefined) {
        this.walls.delete(oldestKey);
      }
    }
    this.walls.set(key, entry);
    return entry;
  }

  query(dim, yaw, pitch, now, budget) {
    const key = (((yaw % GRID) + GRID) % GRID) * 256 + pitch + 128;
    const cached = this.walls.get(key);
    if (cached) {
      const off = dist3(
        cached.from.x,
        cached.from.y,
        cached.from.z,
        this.at.x,
        this.at.y,
        this.at.z,
      );
      if (off < 0.15 ? now - cached.at < 40 : off < this.slack && now - cached.at < 8) {
        cached.used = now;
        this.hits += 1;
        return cached.far;
      }
    }
    if (budget.left <= 0) {
      return undefined;
    }
    this.misses += 1;
    return this.castWallRay(dim, key, now, budget).far;
  }

  recheckStale(dim, moving, now, budget, remaining) {
    let left = remaining;
    for (const [key, w] of this.walls) {
      if (now - w.at < 15 || budget.left <= 0 || left <= 0) {
        break;
      }
      if (now - w.used > 40) {
        this.walls.delete(key);
      } else if (
        !moving &&
        dist3(w.from.x, w.from.y, w.from.z, this.at.x, this.at.y, this.at.z) < 0.15
      ) {
        left -= 1;
        if (Math.abs(this.castWallRay(dim, key, now, budget).far - w.far) > 0.3) {
          return { invalidated: true, remaining: left };
        }
      }
    }
    return { invalidated: false, remaining: left };
  }

  clear() {
    this.walls.clear();
  }
}
