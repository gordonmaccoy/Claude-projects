// Single-process admission order. Only synchronous, side-effect-free student
// operations can share a transaction. Other work always forms a barrier.
function createSessionQueue(lockedMutation) {
  const queues = new Map();

  async function commit(id, batch) {
    let invalid = false;
    try {
      const {session, result} = await lockedMutation(id, s => {
        try {
          return batch.map(job => job.fn(s, job.at));
        } catch (error) {
          invalid = true;
          throw error;
        }
      });
      batch.forEach((job, i) => job.resolve({session, result:result[i]}));
    } catch (error) {
      // On validation failure the transaction was rolled back. Isolate
      // invalid input without retrying an ambiguous database commit.
      if (invalid && batch.length > 1) {
        const mid = Math.floor(batch.length / 2);
        await commit(id, batch.slice(0, mid));
        await commit(id, batch.slice(mid));
      } else {
        for (const job of batch) job.reject(error);
      }
    }
  }

  async function drain(id, queue) {
    while (queue.length) {
      const first = queue[0];
      if (first.student) {
        let count = 1;
        while (count < 64 && queue[count]?.student) count++;
        await commit(id, queue.splice(0, count));
      } else {
        queue.shift();
        try {
          first.resolve(await lockedMutation(id, (s,client) => first.fn(s, first.at,client), first.allowArchived));
        } catch (error) { first.reject(error); }
      }
    }
    queues.delete(id);
  }

  return (id, fn, allowArchived=false, student=false) => new Promise((resolve, reject) => {
    const job = {fn, at:Date.now(), allowArchived, student, resolve, reject};
    const queue = queues.get(id);
    if (queue) return queue.push(job);
    const pending = [job];
    queues.set(id, pending);
    setImmediate(() => drain(id, pending));
  });
}
module.exports = {createSessionQueue};
