// Windows-only ephemeral PostgreSQL for check-classrooms. Never takes a connection URL.
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
module.exports=async function createLocalPool(){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'examio-test-'));
  const bin=path.resolve('output/phase2/pgtools/node_modules/@embedded-postgres/windows-x64/native/bin');
  const run=(name,args)=>execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,timeout:45000,stdio:'inherit'});
  const password=require('node:crypto').randomBytes(32).toString('hex');
  let data=path.join(dir,'db');const pass=path.join(dir,'pw');
  const port=await new Promise((resolve,reject)=>{
    const s=require('node:net').createServer();
    s.once('error',reject).listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))});
  });
  fs.writeFileSync(pass,password+'\n');
  try{run('initdb',['-D',data,'--no-locale','-E','UTF8','-U','synthetic','--auth=scram-sha-256','--pwfile='+pass])}
  finally{fs.unlinkSync(pass)}
  const start=()=>run('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o','-h 127.0.0.1 -p '+port,'-w','start']);
  const connect=()=>new (require('pg').Pool)({host:'127.0.0.1',port,user:'synthetic',database:'postgres',password,ssl:false,max:10,connectionTimeoutMillis:10000});
  const stop=()=>run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  start();
  let pool=connect(),running=true;
  process.once('exit',stop);
  return {
    get pool(){return pool},
    async restoreColdCopy(){
      await pool.end();
      stop();
      running=false;
      const snapshot=path.join(dir,'snapshot');
      fs.cpSync(data,snapshot,{recursive:true,errorOnExist:true,force:false});
      const began=Date.now();
      data=path.join(dir,'restored');
      fs.cpSync(snapshot,data,{recursive:true,errorOnExist:true,force:false});
      start();
      running=true;
      pool=connect();
      await pool.query('SELECT 1');
      return Date.now()-began;
    },
    async close(){
      if(running){await pool.end();stop()}
      process.off('exit',stop);
      fs.rmSync(dir,{recursive:true,force:true});
    }
  };
};
