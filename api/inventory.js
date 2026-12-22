import { inventoryHandler } from '../server/inventory-api.mjs'
import { redisInventory } from '../server/inventory-redis.mjs'

export default inventoryHandler(redisInventory)
