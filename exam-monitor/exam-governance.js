'use strict';
const {randomUUID}=require('node:crypto');
const DAY=86400000;
const actions=new Set(['extend-attempt','review-attempt','practice-attempt','real-attempt','lock-attempt','unlock-attempt','remove-attempt','restore-attempt','start','end','pause','resume','override','finalize-fail','grade-override','trash','archive','unarchive','extend','next-question','rename','download-prepared','email-requested','restore','purge']);
async function record(client,actor,action,target){
  if(!actions.has(action)||!actor||!target)throw Error('Invalid audit event');
  await client.query('INSERT INTO onscreen_v2_admin_audit(id,actor_id,action,target_id) VALUES($1,$2,$3,$4)',
    [randomUUID(),actor,'exam.'+action,target]);
}
// Expire access data only. Do not erase answers, grading evidence or receipts.
// Lock and re-check each row in the UPDATE. Skip archived results and active work.
async function cleanup(pool,now){
  const result=await pool.query(`WITH expired AS (
    SELECT id FROM onscreen_v2_sessions WHERE data->>'phase'='ended' AND data->>'accessRetentionDays'='30'
      AND (data->>'endedAt')::bigint <= $1 AND data->>'archivedAt' IS NULL
      AND data->>'deletedAt' IS NULL AND data->>'accessExpiredAt' IS NULL
      AND data->>'gradingPending' IS DISTINCT FROM 'true'
    ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED
  ) UPDATE onscreen_v2_sessions s SET data=jsonb_set(
    jsonb_set(s.data - 'displayToken','{students}',COALESCE((
       SELECT jsonb_agg(item - 'tokenHash' - 'connectionId' ORDER BY ordinal)
       FROM jsonb_array_elements(s.data->'students') WITH ORDINALITY AS x(item,ordinal)
    ),'[]'::jsonb)),'{accessExpiredAt}',to_jsonb($2::bigint))
    FROM expired WHERE s.id=expired.id`,[now-30*DAY,now]);
  const audit=await pool.query("DELETE FROM onscreen_v2_admin_audit WHERE action LIKE 'exam.%' AND created_at <= $1",[new Date(now-730*DAY)]);
  return {sessions:result.rowCount,audit:audit.rowCount};
}
module.exports={record,cleanup};
