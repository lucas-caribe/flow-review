// How the picture and the details share their height (frontends/orca/ui/split.ts).
import { assert, test } from 'orca/testing'
import { held, keyed, valueOf, type Room } from '../split'

const room: Room = { both: 700, picture: 112, details: 93 }
const low: Room = { ...room, both: 180 }

test('both parts keep their least, and the details do where there is no room for both', () => {
  assert.equal(held(room, 300), 300)
  assert.equal(held(room, 10), 93)
  assert.equal(held(room, 9999), 588)
  assert.equal(held(low, 300), 93)
  assert.equal(held({ ...room, both: 400 }, 300), 288)
})

test('the value goes from the picture at its least to the details at theirs', () => {
  assert.equal(valueOf(room, 588), 0)
  assert.equal(valueOf(room, 93), 100)
  assert.equal(valueOf(room, 340.5), 50)
  assert.equal(valueOf(room, 9999), 0)
  assert.equal(valueOf(low, 93), 0)
})

test('the arrows move the divider, Home and End go to its ends, and Enter puts it back', () => {
  assert.equal(keyed(room, 300, 'ArrowUp'), 316)
  assert.equal(keyed(room, 300, 'ArrowDown'), 284)
  assert.equal(keyed(room, 100, 'ArrowDown'), 93)
  assert.equal(keyed(room, 580, 'ArrowUp'), 588)
  assert.equal(keyed(room, 300, 'Home'), 588)
  assert.equal(keyed(room, 300, 'End'), 93)
  assert.equal(keyed(room, 300, 'Enter'), null)
  assert.equal(keyed(room, 300, 'ArrowLeft'), undefined)
  assert.equal(keyed(room, 300, 'r'), undefined)
})
