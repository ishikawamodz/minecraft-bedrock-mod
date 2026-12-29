import { EquipmentSlot, system, world } from "@minecraft/server";
import { createDurabilityRuntime } from "../core/durabilityLogic.js";

let started = false;

/**
 * Starts the 6-slot Durability Viewer controller once per world load.
 */
export function startDurabilityViewer() {
  if (started) {
    return null;
  }
  started = true;
  return createDurabilityRuntime({
    systemApi: system,
    worldApi: world,
    equipmentSlots: {
      Offhand: EquipmentSlot.Offhand,
      Mainhand: EquipmentSlot.Mainhand,
      Head: EquipmentSlot.Head,
      Chest: EquipmentSlot.Chest,
      Legs: EquipmentSlot.Legs,
      Feet: EquipmentSlot.Feet,
    },
  });
}
