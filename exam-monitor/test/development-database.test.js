const test = require('node:test');
const assert = require('node:assert/strict');
const {developmentDatabase} = require('../development-database');
const url='postgresql://test:test@pg.railway.internal:5432/test';
const env={DATABASE_URL:url, EXAMIO_DEV_DATABASE_URL:url, SUPABASE_URL:'https://manrnfqgtarscisbkyna.supabase.co'};
test('Development requires matching private PostgreSQL reference and dedicated auth',()=>{
  assert.equal(developmentDatabase(env).connectionString,url);
  for(const overrides of [{EXAMIO_DEV_DATABASE_URL:undefined},{DATABASE_URL:url+'2'},{SUPABASE_URL:'https://other.example'}])
    assert.throws(()=>developmentDatabase({...env,...overrides}));
  for(const other of [url+'?host=other',url.replace('railway.internal','example.org')])
    assert.throws(()=>developmentDatabase({...env,DATABASE_URL:other,EXAMIO_DEV_DATABASE_URL:other}));
});
