import { checklistHandler } from '../server/checklist-api.mjs'
import { redisDesk } from '../server/redis-checklist-store.mjs'

export default checklistHandler(redisDesk)
