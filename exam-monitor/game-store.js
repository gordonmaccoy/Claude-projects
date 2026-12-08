const {randomUUID,randomInt}=require('node:crypto');
const game=require('./game');
const {createSampleGame,isSampleTitle}=require('./game-sample');
const reportId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const problem=(message,status=404)=>Object.assign(new Error(message),{status});
function createGameStore(pool,accounts){
 const live="expires_at>$2 AND NOT EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=s.owner_id AND a.state<>'active')";
 const visibleReport="EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=r.owner_id AND a.state='active')";
 const withFolder=data=>data?{...data,folderId:data.folderId??null}:null;
 let lastMediaCleanup=0;
 const methods={
  async saveGameMedia(ownerId,{type,mime,name,bytes}){return accounts.withOwner(ownerId,async()=>{
   await methods.cleanupGameMedia(Date.now(),ownerId);
   const used=Number((await pool.query('SELECT COALESCE(SUM(octet_length(bytes)),0) AS used FROM onscreen_v2_game_media WHERE owner_id=$1',[ownerId])).rows[0].used);
   if(used+bytes.length>250*1024*1024)throw problem('Game media storage is full (250 MB). Remove unused media from saved games; unused uploads are cleared after 24 hours.',400);
   const id=require('node:crypto').randomBytes(32).toString('hex');
   await pool.query('INSERT INTO onscreen_v2_game_media(id,owner_id,type,mime,name,bytes) VALUES($1,$2,$3,$4,$5,$6)',[id,ownerId,type,mime,name,bytes]);
   return {type,url:'/game-api/media/'+id,name};
  });},
  async cleanupGameMedia(now=Date.now(),ownerId){
   if(!ownerId){const owners=(await pool.query("SELECT DISTINCT m.owner_id FROM onscreen_v2_game_media m JOIN onscreen_v2_accounts a ON a.owner_id=m.owner_id WHERE a.state='active'")).rows;for(const owner of owners)await methods.cleanupGameMedia(now,owner.owner_id);return;}
   return accounts.withOwner(ownerId,async()=>{
    const used="EXISTS(SELECT 1 FROM onscreen_v2_games g, jsonb_array_elements(g.data->'questions') q WHERE q->'media'->>'url'='/game-api/media/'||m.id) OR EXISTS(SELECT 1 FROM onscreen_v2_game_sessions s, jsonb_array_elements(s.data->'game'->'questions') q WHERE s.expires_at>$1 AND q->'media'->>'url'='/game-api/media/'||m.id)";
    await pool.query('UPDATE onscreen_v2_game_media m SET unused_since=NULL WHERE owner_id=$2 AND ('+used+')',[now,ownerId]);
    await pool.query('UPDATE onscreen_v2_game_media m SET unused_since=$1 WHERE owner_id=$2 AND unused_since IS NULL AND NOT ('+used+')',[now,ownerId]);
    await pool.query('DELETE FROM onscreen_v2_game_media m WHERE owner_id=$2 AND unused_since<$3 AND NOT ('+used+')',[now,ownerId,now-86400000]);
   });
  },
  async getGameMedia(id,metadataOnly=false){if(!/^[a-f0-9]{64}$/.test(id))return null;return (await pool.query("SELECT "+(metadataOnly?'m.id,m.owner_id,m.type':'m.*')+" FROM onscreen_v2_game_media m JOIN onscreen_v2_accounts a ON a.owner_id=m.owner_id WHERE m.id=$1 AND a.state='active'",[id])).rows[0]||null;},
  async listGameFolders(ownerId){return (await pool.query("SELECT id,name FROM onscreen_v2_game_folders f WHERE owner_id=$1 AND NOT EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=f.owner_id AND a.state<>'active') ORDER BY LOWER(name),id",[ownerId])).rows;},
  async createGameFolder(ownerId,name){return accounts.withOwner(ownerId,async()=>{
   if(typeof name!=='string'||!name.trim()||name.trim().length>100||/[\x00-\x1f\x7f]/.test(name))throw problem('Use a folder name of 1–100 characters.',400);
   const result=await pool.query('INSERT INTO onscreen_v2_game_folders(id,owner_id,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id,name',[randomUUID(),ownerId,name.trim()]);
   if(!result.rows.length)throw problem('A game folder with that name already exists.',409);return result.rows[0];
  });},
  async ensureSampleGame(ownerId,language){return accounts.withOwner(ownerId,async()=>{
   const marker=(await pool.query('SELECT game_sample_initialized FROM onscreen_v2_accounts WHERE owner_id=$1',[ownerId])).rows[0];
   const existing=(await methods.listGames(ownerId)).find(g=>isSampleTitle(g.title));
   if(marker.game_sample_initialized)return existing||null;
   const sample=existing||await methods.saveGame(ownerId,createSampleGame(language));
   await pool.query('UPDATE onscreen_v2_accounts SET game_sample_initialized=TRUE WHERE owner_id=$1',[ownerId]);
   return sample;
  });},
  async listGames(ownerId){return (await pool.query("SELECT g.data,g.play_count FROM onscreen_v2_games g WHERE owner_id=$1 AND NOT EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=g.owner_id AND a.state<>'active') ORDER BY updated_at DESC",[ownerId])).rows.map(r=>({...withFolder(r.data),playCount:r.play_count}));},
  async getGame(ownerId,id){return withFolder((await pool.query("SELECT g.data FROM onscreen_v2_games g WHERE owner_id=$1 AND id=$2 AND NOT EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=g.owner_id AND a.state<>'active')",[ownerId,id])).rows[0]?.data);},
  async saveGame(ownerId,input,updateOnly=false){return accounts.withOwner(ownerId,async()=>{
   const clean=game.validateGame(input),id=input.id||randomUUID();if(typeof id!=='string'||id.length>100)throw problem('Invalid game identifier.',400);
   let folderId=input.folderId;
   if(folderId===undefined)folderId=(await methods.getGame(ownerId,id))?.folderId??null;
   if(folderId!==null){
    if(typeof folderId!=='string'||!folderId||folderId.length>100)throw problem('Choose a valid game folder.',400);
    if(!(await pool.query('SELECT id FROM onscreen_v2_game_folders WHERE owner_id=$1 AND id=$2',[ownerId,folderId])).rows.length)throw problem('Game folder not found.');
   }
   for(const q of clean.questions){if(q.media?.url.startsWith('/game-api/media/')){const asset=await methods.getGameMedia(q.media.url.split('/').pop(),true);if(!asset||asset.owner_id!==ownerId||asset.type!==q.media.type)throw problem('Upload this media file to your own account before saving.',400);}}
   const data={...clean,id,folderId};let result;
   if(updateOnly)result=await pool.query('UPDATE onscreen_v2_games SET data=$3,updated_at=NOW() WHERE owner_id=$1 AND id=$2 RETURNING id',[ownerId,id,JSON.stringify(data)]);
   else result=await pool.query('INSERT INTO onscreen_v2_games(id,owner_id,data) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW() WHERE onscreen_v2_games.owner_id=EXCLUDED.owner_id RETURNING id',[id,ownerId,JSON.stringify(data)]);
   if(!result.rows.length)throw problem('Game not found.');return data;
  });},
  async deleteGame(ownerId,id){return accounts.withOwner(ownerId,async()=>!!(await pool.query('DELETE FROM onscreen_v2_games WHERE owner_id=$1 AND id=$2 RETURNING id',[ownerId,id])).rows.length);},
  async listGameReports(ownerId){
   return (await pool.query(`SELECT data-'participants'-'questions' AS data FROM onscreen_v2_game_reports r
    WHERE owner_id=$1 AND ${visibleReport} ORDER BY completed_at DESC,id DESC`,[ownerId])).rows.map(r=>r.data);
  },
  async getGameReport(ownerId,id){
   if(typeof id!=='string'||!reportId.test(id))return null;
   return (await pool.query(`SELECT data FROM onscreen_v2_game_reports r WHERE owner_id=$1 AND id=$2 AND ${visibleReport}`,[ownerId,id])).rows[0]?.data??null;
  },
  async deleteGameReports(ownerId,ids){
   if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>typeof id!=='string'||!reportId.test(id)))throw problem('Select between 1 and 500 game reports to delete.',400);
   return accounts.withOwner(ownerId,async()=>{
    const result=await pool.query('DELETE FROM onscreen_v2_game_reports WHERE owner_id=$1 AND id=ANY($2::text[]) RETURNING id',[ownerId,[...new Set(ids)]]);
    return result.rows.length;
   });
  },
  async createGameSession(s){return accounts.withOwner(s.ownerId,async()=>{
   const active=Number((await pool.query('SELECT COUNT(*) AS count FROM onscreen_v2_game_sessions WHERE owner_id=$1 AND expires_at>$2',[s.ownerId,Date.now()])).rows[0].count);if(active>=3)throw problem('Close an existing game before launching another.',409);
   s.roomName ||= game.newGameRoomName();
   // PIN and room-name uniqueness is enforced by the database, never by a race-prone preflight.
   for(let i=0;i<20;i++){const result=await pool.query('INSERT INTO onscreen_v2_game_sessions(id,owner_id,pin,data,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',[s.id,s.ownerId,s.pin,JSON.stringify(s),s.expiresAt]);if(result.rows.length)return s;s.pin=String(randomInt(100000,1000000));s.roomName=game.newGameRoomName();}
   throw problem('Unable to reserve a game room. Try again.',409);
  });},
  async getGameSession(id,now=Date.now()){return (await pool.query(`SELECT data FROM onscreen_v2_game_sessions s WHERE id=$1 AND ${live}`,[id,now])).rows[0]?.data||null;},
  async findGamePin(pin,now=Date.now()){return (await pool.query(`SELECT data FROM onscreen_v2_game_sessions s WHERE pin=$1 AND ${live}`,[pin,now])).rows[0]?.data||null;},
  async findGameRoom(key,now=Date.now()){return (await pool.query(`SELECT data FROM onscreen_v2_game_sessions s WHERE LOWER(data->>'roomName')=$1 AND ${live} AND data->>'phase'<>'closed'`,[key,now])).rows[0]?.data||null;},
  async listGameSessions(ownerId,now=Date.now()){return (await pool.query(`SELECT data FROM onscreen_v2_game_sessions s WHERE owner_id=$1 AND ${live} ORDER BY created_at DESC`,[ownerId,now])).rows.map(r=>r.data);},
  async activeGameSessions(now=Date.now()){return (await pool.query("SELECT data FROM onscreen_v2_game_sessions s WHERE expires_at>$1 AND NOT EXISTS(SELECT 1 FROM onscreen_v2_accounts a WHERE a.owner_id=s.owner_id AND a.state<>'active')",[now])).rows.map(r=>r.data);},
  async mutateGame(id,fn){
   const owner=(await pool.query('SELECT owner_id FROM onscreen_v2_game_sessions WHERE id=$1',[id])).rows[0]?.owner_id;if(!owner)throw problem('Game not found or expired.');
   return accounts.withOwner(owner,async()=>{
    const row=(await pool.query('SELECT data,expires_at FROM onscreen_v2_game_sessions WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!row||Number(row.expires_at)<=Date.now())throw problem('Game not found or expired.',410);
    const session=row.data,previousPhase=session.phase,wasStarted=Number.isSafeInteger(session.gameStartedAt),result=await fn(session);
    if(!wasStarted&&Number.isSafeInteger(session.gameStartedAt)&&session.sourceGameId)await pool.query('UPDATE onscreen_v2_games SET play_count=play_count+1 WHERE id=$1 AND owner_id=$2',[session.sourceGameId,owner]);
    // Saving inside the same locked transaction prevents duplicates and guarantees
    // a finished room and its report commit together. Never regenerate on reads.
    const report=previousPhase!=='podium'&&game.completedGameReport(session);
    if(report)await pool.query('INSERT INTO onscreen_v2_game_reports(id,owner_id,completed_at,data) VALUES($1,$2,$3,$4)',[report.id,owner,report.completedAt,JSON.stringify(report)]);
    await pool.query('UPDATE onscreen_v2_game_sessions SET data=$2,expires_at=$3 WHERE id=$1',[id,JSON.stringify(session),session.expiresAt]);
    return {session,result};
   });
  },
  async closeGame(ownerId,id){return accounts.withOwner(ownerId,async()=>!!(await pool.query('DELETE FROM onscreen_v2_game_sessions WHERE owner_id=$1 AND id=$2 RETURNING id',[ownerId,id])).rows.length);},
  async purgeExpiredGames(now=Date.now()){if(now-lastMediaCleanup>3600000){lastMediaCleanup=now;await methods.cleanupGameMedia(now);}await pool.query("DELETE FROM onscreen_v2_game_sessions WHERE expires_at<=$1 OR data->>'phase'='closed'",[now]);}
 };
 return {methods,async init(){
  await pool.query('CREATE TABLE IF NOT EXISTS onscreen_v2_game_media(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES onscreen_v2_accounts(owner_id),type TEXT NOT NULL,mime TEXT NOT NULL,name TEXT NOT NULL,bytes BYTEA NOT NULL,unused_since BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW())*1000)::BIGINT)');
  await pool.query('ALTER TABLE onscreen_v2_game_media ENABLE ROW LEVEL SECURITY');
  await pool.query('CREATE INDEX IF NOT EXISTS onscreen_v2_game_media_owner ON onscreen_v2_game_media(owner_id)');await pool.query('ALTER TABLE onscreen_v2_accounts ADD COLUMN IF NOT EXISTS game_sample_initialized BOOLEAN NOT NULL DEFAULT FALSE');await pool.query('CREATE TABLE IF NOT EXISTS onscreen_v2_game_folders(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES onscreen_v2_accounts(owner_id),name TEXT NOT NULL)');await pool.query('ALTER TABLE onscreen_v2_game_folders ENABLE ROW LEVEL SECURITY');await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS onscreen_v2_game_folders_name ON onscreen_v2_game_folders(owner_id,LOWER(name))');await pool.query('CREATE TABLE IF NOT EXISTS onscreen_v2_games(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES onscreen_v2_accounts(owner_id),data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');await pool.query('CREATE INDEX IF NOT EXISTS onscreen_v2_games_owner ON onscreen_v2_games(owner_id)');await pool.query('CREATE TABLE IF NOT EXISTS onscreen_v2_game_sessions(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES onscreen_v2_accounts(owner_id),pin TEXT UNIQUE NOT NULL,data JSONB NOT NULL,expires_at BIGINT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS onscreen_v2_game_sessions_room_name ON onscreen_v2_game_sessions(LOWER(data->>'roomName'))");await pool.query('CREATE INDEX IF NOT EXISTS onscreen_v2_game_sessions_owner ON onscreen_v2_game_sessions(owner_id)');await pool.query('CREATE INDEX IF NOT EXISTS onscreen_v2_game_sessions_expiry ON onscreen_v2_game_sessions(expires_at)');
  await pool.query('CREATE TABLE IF NOT EXISTS onscreen_v2_game_reports(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES onscreen_v2_accounts(owner_id),completed_at BIGINT NOT NULL,data JSONB NOT NULL)');
  await pool.query('ALTER TABLE onscreen_v2_games ADD COLUMN IF NOT EXISTS play_count INTEGER NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE onscreen_v2_game_reports ENABLE ROW LEVEL SECURITY');
  await pool.query('CREATE INDEX IF NOT EXISTS onscreen_v2_game_reports_owner ON onscreen_v2_game_reports(owner_id,completed_at DESC,id DESC)');
 }};
}
module.exports={createGameStore};
