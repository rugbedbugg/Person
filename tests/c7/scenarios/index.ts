/** The C7 behavioural scenario catalogue (ADR 0024). Frozen at the manifest. */
import type { Scenario } from "../scenario.ts";
import { adv1RawTemptation } from "./adv1-raw-temptation.ts";
import { er1LavaWood } from "./er1-lava-wood.ts";
import { nvp1Shelter } from "./nvp1-shelter.ts";
import { nvp2StorageHome } from "./nvp2-storage-home.ts";
import { nvp3ShelterStone } from "./nvp3-shelter-stone.ts";
import { rf1Food } from "./rf1-food.ts";
import { rf2FoodHere } from "./rf2-food-here.ts";
import { rf3IslandCow } from "./rf3-island-cow.ts";

export const SCENARIOS: Scenario[] = [
  rf1Food,
  rf2FoodHere,
  rf3IslandCow,
  nvp1Shelter,
  nvp2StorageHome,
  nvp3ShelterStone,
  er1LavaWood,
  adv1RawTemptation,
];
