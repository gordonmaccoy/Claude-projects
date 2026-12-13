// Windows-only ephemeral PostgreSQL for check-classrooms. Never takes a connection URL.
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
module.exports=async function createLocalPool(){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'examio-test-'));
  const bin=path.resolve('output/phase2/pgtools/node_modules/@embedded-postgres/windows-x64/native/bin');
  const run=(name,args)=>execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,timeout:45000,stdio:'inherit'});
  const password=require('node:crypto').randomBytes(32).toString('hex');
  const data=path.join(dir,'db'), pass=path.join(dir,'pw');
  const port=await new Promise((resolve,reject)=>{
    const s=require('node:net').createServer();
    s.once('error',reject).listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))});
  });
  fs.writeFileSync(pass,password+'\n');
  try{run('initdb',['-D',data,'--no-locale','-E','UTF8','-U','synthetic','--auth=scram-sha-256','--pwfile='+pass])}
  finally{fs.unlinkSync(pass)}
  run('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o','-h 127.0.0.1 -p '+port,'-w','start']);
  const pool=new (require('pg').Pool)({host:'127.0.0.1',port,user:'synthetic',database:'postgres',password,ssl:false,max:10,connectionTimeoutMillis:10000});
  const stop=()=>run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  process.once('exit',stop);
  return {pool,async close(){await pool.end();stop();process.off('exit',stop);fs.rmSync(dir,{recursive:true,force:true})}};
};
