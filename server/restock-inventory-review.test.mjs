import { describe, expect, it, vi } from 'vitest'
import { inventoryMissDays } from './restock-inventory-review.mjs'

function packet(day, age, status = 'miss', kind = 'regular') {
  return {
    kind, printedAt: '2026-12-0' + day + 'T14:30:00Z',
    rows: [{id:'pull', key:'azul', age, section:age ? 'follow' : 'regular', qtyToPull:2}],
    results: {pull:{status, count:status === 'miss' ? 0 : null}},
  }
}

async function review(runs, index = runs.length - 1) {
  const ids = runs.map((_, i) => 'run-' + i)
  const read = vi.fn(async id => runs[ids.indexOf(id)])
  const days = await inventoryMissDays({...runs[index], id:ids[index]}, ids, read)
  return {days, reads:read.mock.calls.flat()}
}

describe('inventory miss days', () => {
  it('includes the first and second checklist without inferring any misses from age', async () => {
    const first = packet(1,0)
    expect(await review([first])).toEqual({days:new Map([['azul',1]]), reads:[]})
    expect(await review([first,packet(2,1)])).toEqual({days:new Map([['azul',2]]), reads:['run-0']})
    expect((await review([packet(2,9)])).days).toEqual(new Map([['azul',1]]))
  })

  it('skips missing or invalid dates without guessing from the current time', async () => {
    const undated = packet(2,1)
    delete undated.printedAt
    for (const current of [undated,{...undated,printedAt:'invalid'}]) {
      expect(await review([packet(1,0),current])).toEqual({days:new Map(), reads:[]})
      expect((await review([packet(1,0),current,packet(3,2)])).days).toEqual(new Map([['azul',2]]))
    }
  })

  it('counts mixed products independently and reads each earlier packet only once', async () => {
    const first = packet(1,0)
    const second = packet(2,1)
    const third = packet(3,2)
    function addMiss(run, key, age) {
      run.rows.push({...run.rows[0],id:key,key,age,section:age ? 'follow' : 'regular'})
      run.results[key] = {...run.results.pull}
    }
    addMiss(second,'catan',0)
    addMiss(third,'catan',1)
    addMiss(third,'paint',0)
    expect(await review([first,second,third])).toEqual({
      days:new Map([['azul',3],['catan',2],['paint',1]]), reads:['run-1','run-0'],
    })
  })

  it('counts distinct Central print dates, including a prior Additional miss and fresh demand merged into a carry', async () => {
    const first = packet(1, 0, 'miss', 'additional')
    const second = packet(2, 1)
    const late = {...packet(3, 2), printedAt:'2026-12-03T05:59:00Z'} // Still Dec 2 in Chicago
    const third = {...packet(3, 3), printedAt:'2026-12-03T06:01:00Z'}
    third.rows[0].section = 'regular'
    expect((await review([first,second,late])).days.get('azul')).toBe(2)
    expect((await review([first,second,late,third])).days.get('azul')).toBe(3)
  })

  it('ignores unchecked work and skips without erasing confirmed misses or counting the same day twice', async () => {
    const history = [packet(1,0), packet(1,0,'miss','additional'), packet(2,1,'skip'), packet(3,2)]
    history[3].results.pull.autoUnchecked = true
    expect((await review(history)).days.size).toBe(0)
    expect((await review([...history, packet(4,3)])).days.get('azul')).toBe(2)
    expect((await review([...history, packet(4,3), packet(5,4)])).days.get('azul')).toBe(3)
  })

  it('can reach the third day on an Additional pull and resets after a same-day find', async () => {
    const history = [packet(1,0), packet(2,1), packet(3,2,'skip')]
    const extra = packet(3,0,'miss','additional')
    expect((await review([...history,extra])).days.get('azul')).toBe(3)
    expect((await review([...history,extra,packet(3,0,'found','additional'),extra])).days.get('azul')).toBe(1)
  })

  it.each(['found','partial-out','partial-check','retired'])('stops at a %s result even on an Additional run', async status => {
    const history = [packet(1,0), packet(2,1), packet(2,0,status,'additional'), packet(3,2)]
    expect((await review(history)).days.get('azul')).toBe(1)
  })

  it.each(['partial-check','partial-out','skip','', 'found'])('omits a current %s result without reading history', async status => {
    const history = [packet(1,0), packet(2,1), packet(3,2,status)]
    expect(await review(history)).toEqual({days:new Map(),reads:[]})
  })

  it('does not count Verify Stock or carry a resolved item into a fresh sequence', async () => {
    const verify = packet(2,1,'out')
    verify.rows[0].section = 'verify'
    expect((await review([packet(1,0),verify])).days.size).toBe(0)
    expect((await review([packet(1,0), verify, packet(3,2)])).days.get('azul')).toBe(1)
    expect((await review([packet(1,0), packet(2,0), packet(3,1)])).days.get('azul')).toBe(2)
    const fresh = await review([packet(1,0), packet(2,1), packet(3,0)])
    expect(fresh).toEqual({days:new Map([['azul',1]]),reads:[]})
    verify.results.pull.status = 'recheck'
    expect((await review([packet(1,0),verify])).days.size).toBe(0)
  })

  it('excludes products with stock found in another part, including when finishing out of order', async () => {
    const third = packet(3,2)
    third.rows.push({id:'verify', key:'azul', section:'verify', qtyToPull:0, part:2})
    third.results.verify = {status:'verify-found',count:1}
    expect((await review([packet(1,0),packet(2,1),third])).days.size).toBe(0)
    const later = packet(3,0,'found','additional')
    expect((await review([packet(1,0),packet(2,1),packet(3,2),later],2)).days.size).toBe(0)
    expect((await review([packet(1,0),later],0)).days.size).toBe(0)
    expect((await review([packet(1,0),packet(2,0,'miss','additional')],0)).days.get('azul')).toBe(1)
  })

  it('keeps an unresolved fourth miss flagged and stops reading once three dates are known', async () => {
    const result = await review([packet(1,0), packet(2,1), packet(3,2), packet(4,3)])
    expect(result).toEqual({days:new Map([['azul',3]]),reads:['run-2','run-1']})
    expect((await review([packet(1,0), packet(2,1), packet(3,2,'skip')])).reads).toEqual([])
  })
})
