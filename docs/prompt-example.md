Please work through my code review of the uncommitted changes in `checkout-demo` (branch `master`). Each comment is pinned to a file and a line range (new-side line numbers; "old" means removed lines), with the code I selected.

For each comment, either:
- address it: make the change, then say in one line what you changed; or
- reply to it: explain why the code should stay as it is, or ask what you need to know.

Answer per comment, by its number. Change only what the comments ask for.

Then look into each failed manual check (F1, F2, ...): find the cause and fix it, or say why the result is expected.

**Overall:** Nice and small. One real bug: the shared idempotency key.

---

### 1. `app/payments/charge.py` L19
_Flow: Declined card at checkout › charge(): paid or declined?_

```python
   19 +     result = gateway.charge(card, order.total, key=f"{order.id}:charge")
```

**Comment:** Use a key per attempt (e.g. f"{order.id}:charge:{attempt}"), or the retry just replays the first decline.

---

### Manual checks that failed

**F1. The retry can succeed** (AC1)
1. Wait for the worker to run `retry_charge`.
- Expected: The order is `paid`, with one charge on the card.
- What happened: Order went to failed. The gateway returned the cached decline.

---

To work through this with flow-review, save this whole prompt to a file and run `~/.claude/skills/flow-review/cli/flow-review paste <file>`. It keeps my progress (the `flow-review-state` block below) for the next page, and says how to store your reply to each comment and failed check. `~/.claude/skills/flow-review/cli/flow-review guide --for html` has the rest: updating the review and writing the page again.

```flow-review-state
{"v":2,"review":"fr-12","created":"2026-12-23T09:30:00.000Z","diff":"22fcad7ebcf32e62","at":1798012750036,"round":1,"sent":true,"steps":{"checkout/entry":"vt9ky519za","checkout/charge":"bsb78wfs7t","checkout/soft":"1yn9y7yp9hr","checkout/pending":"ni7svnoimc","checkout/queue":"229fa0ncb9x","checkout/accepted":"bosepfvd4b","checkout/hard":"1kft2st0jbd","retry/task":"ipn4hq4wqk","retry/still":"z73ldtyqhm","retry/again":"uuzpptego8","retry/fail":"22uhxj2l3lt","retry/tests":"19xkbfct4z"},"reviewed":["checkout/entry","checkout/charge","checkout/soft","checkout/pending","checkout/queue","checkout/accepted","checkout/hard","retry/task","retry/still","retry/again","retry/fail","retry/tests"],"unreviewed":[],"ranges":[["app/api/checkout.py",2,10],["app/api/checkout.py",14,15],["app/payments/charge.py",0,27],["app/payments/charge.py",28,28],["app/payments/charge.py",29,29],["app/payments/charge.py",30,31],["app/payments/charge.py",32,32],["app/payments/codes.py",0,11],["app/orders/models.py",2,6],["app/orders/models.py",16,19],["app/payments/tasks.py",0,9],["app/payments/tasks.py",10,12],["app/payments/tasks.py",13,14],["app/payments/tasks.py",15,16],["app/orders/service.py",0,3],["tests/payments/test_retry.py",0,24]],"unranged":[],"tests":{"soft":{"result":"pass","note":"","fp":"1u817pqrb6o"},"retry-ok":{"result":"fail","note":"Order went to failed. The gateway returned the cached decline.","fp":"w19ukn045n"}},"comments":[{"id":"cmxzud375","file":"app/payments/charge.py","rows":[24,24],"ctx":"Declined card at checkout › charge(): paid or declined?","text":"Use a key per attempt (e.g. f\"{order.id}:charge:{attempt}\"), or the retry just replays the first decline.","code":[["+",null,19,"    result = gateway.charge(card, order.total, key=f\"{order.id}:charge\")"]]}],"removed":[],"failed":[{"id":"retry-ok","title":"The retry can succeed"}],"overall":"Nice and small. One real bug: the shared idempotency key."}
```
