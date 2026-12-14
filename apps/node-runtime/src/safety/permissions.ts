import type { ContainerView, EntityView } from "../embodiment/types.ts";
import { ProtectedAreas } from "./protected-areas.ts";
import {
  type MinecraftConfig,
  type Position,
  type MinecraftPermission,
} from "#minecraft";

export interface PermissionVerdict {
  allowed: boolean;
  reason: string;
}

const allow = (): PermissionVerdict => ({ allowed: true, reason: "permitted" });
const deny = (reason: string): PermissionVerdict => ({
  allowed: false,
  reason,
});

/**
 * Capability gate.
 *
 * Every physical capability is explicit and fails closed. Solo configurations
 * keep non-owned deposits, named or tamed animal hunting, villager harm and
 * player combat disabled, while multi-Person worlds may enable them in config.
 */
export class PermissionGate {
  readonly areas: ProtectedAreas;
  readonly #config: MinecraftConfig;

  constructor(
    config: MinecraftConfig,
    areas: ProtectedAreas = new ProtectedAreas(config),
  ) {
    this.#config = config;
    this.areas = areas;
  }

  get permissions(): MinecraftConfig["permissions"] {
    return this.#config.permissions;
  }

  mayEnter(position: Position): PermissionVerdict {
    return this.areas.permitted(position) ? allow() : deny("protected_area");
  }

  mayHarvest(position: Position): PermissionVerdict {
    if (!this.areas.permitted(position)) return deny("protected_area");
    if (!this.areas.harvestable(position)) return deny("outside_resource_area");
    return allow();
  }

  mayMine(position: Position): PermissionVerdict {
    return this.mayHarvest(position);
  }

  mayBuild(position: Position): PermissionVerdict {
    if (!this.#config.permissions.building.enabled)
      return deny("building_disabled");
    if (!this.areas.permitted(position)) return deny("protected_area");
    return allow();
  }

  mayEmergencyDig(position: Position): PermissionVerdict {
    if (!this.areas.permitted(position)) return deny("protected_area");
    if (!this.areas.harvestable(position)) return deny("outside_resource_area");
    return allow();
  }

  /** Hunting targets food animals permitted by configuration. */
  mayHunt(entity: EntityView): PermissionVerdict {
    if (entity.player) return deny("player_target_forbidden");
    if (entity.villager) return deny("villager_target_forbidden");
    if (entity.named && !this.#config.permissions.hunting.namedAnimals)
      return deny("named_animal_forbidden");
    if (entity.tamed && !this.#config.permissions.hunting.tamedAnimals)
      return deny("tamed_animal_forbidden");
    if (!entity.passive) return deny("not_a_passive_animal");
    if (!this.#config.permissions.hunting.passiveUnnamedAnimals)
      return deny("hunting_disabled");
    if (!this.areas.permitted(entity.position)) return deny("protected_area");
    return allow();
  }

  /** Direct combat against animals, mobs or configured social targets. */
  mayAttack(entity: EntityView): PermissionVerdict {
    if (entity.player) {
      if (!this.#config.permissions.players.combat)
        return deny("player_target_forbidden");
      return this.areas.permitted(entity.position)
        ? allow()
        : deny("protected_area");
    }
    if (entity.villager) {
      if (!this.#config.permissions.villagers.harm)
        return deny("villager_target_forbidden");
      return this.areas.permitted(entity.position)
        ? allow()
        : deny("protected_area");
    }
    if (entity.hostile) {
      return this.areas.permitted(entity.position)
        ? allow()
        : deny("protected_area");
    }
    if (entity.named && !this.#config.permissions.hunting.namedAnimals)
      return deny("named_animal_forbidden");
    if (entity.tamed && !this.#config.permissions.hunting.tamedAnimals)
      return deny("tamed_animal_forbidden");
    if (entity.passive || entity.neutral) {
      if (!this.#config.permissions.hunting.passiveUnnamedAnimals)
        return deny("hunting_disabled");
      return this.areas.permitted(entity.position)
        ? allow()
        : deny("protected_area");
    }
    return deny("not_a_permitted_target");
  }

  /** Bounded self-defence during an emergency. */
  mayDefend(entity: EntityView): PermissionVerdict {
    if (entity.player && !this.#config.permissions.players.combat)
      return deny("player_target_forbidden");
    if (entity.villager && !this.#config.permissions.villagers.harm)
      return deny("villager_target_forbidden");
    if (entity.tamed && !this.#config.permissions.hunting.tamedAnimals)
      return deny("owned_entity_forbidden");
    if (entity.named && !this.#config.permissions.hunting.namedAnimals)
      return deny("owned_entity_forbidden");
    if (!entity.hostile) return deny("not_a_hostile");
    return allow();
  }

  mayDeposit(container: ContainerView): PermissionVerdict {
    const owned = container.storageId !== null;
    if (owned) {
      if (!this.#config.permissions.containers.owned.deposit)
        return deny("owned_deposit_disabled");
    } else if (!this.#config.permissions.containers.existing.deposit) {
      return deny("existing_container_deposit_forbidden");
    }
    if (!this.areas.permitted(container.position))
      return deny("protected_area");
    return allow();
  }

  mayWithdraw(container: ContainerView): PermissionVerdict {
    const owned = container.storageId !== null;
    const setting = owned
      ? this.#config.permissions.containers.owned.withdraw
      : this.#config.permissions.containers.existing.withdraw;
    if (!setting)
      return deny(
        owned ? "owned_withdraw_disabled" : "existing_withdraw_disabled",
      );
    if (!this.areas.permitted(container.position))
      return deny("protected_area");
    return allow();
  }

  /** Which of a skill's declared permissions are currently unavailable. */
  missingFor(required: readonly string[]): string[] {
    const config = this.#config.permissions;
    const granted: Record<MinecraftPermission, boolean> = {
      harvest_resource: true,
      mine_resource: true,
      build: config.building.enabled,
      hunt_passive_animal: config.hunting.passiveUnnamedAnimals,
      place_owned_storage: config.building.enabled,
      deposit:
        config.containers.owned.deposit || config.containers.existing.deposit,
      withdraw: config.containers.owned.withdraw,
      withdraw_existing_container: config.containers.existing.withdraw,
      emergency_dig: true,
      craft: true,
      consume: true,
    };
    // A permission this gate does not know is a permission it does not grant.
    return required.filter(
      (permission) => !granted[permission as MinecraftPermission],
    );
  }

  /** The summary Node publishes in the Observation. */
  summary(): Record<string, boolean> {
    const config = this.#config.permissions;
    return {
      harvest: true,
      mine: true,
      build: config.building.enabled,
      huntPassive: config.hunting.passiveUnnamedAnimals,
      depositOwned: config.containers.owned.deposit,
      withdrawOwned: config.containers.owned.withdraw,
      withdrawExisting: config.containers.existing.withdraw,
      craft: true,
      consume: true,
    };
  }
}
