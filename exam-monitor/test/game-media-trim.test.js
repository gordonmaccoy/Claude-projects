const {test}=require('node:test'),assert=require('node:assert/strict');
const trim=require('../public/game-media-trim');
const game=require('../game');
const quiz=media=>({title:'Clip',questions:[{id:'q',text:'Listen?',options:[{id:'a',text:'A'},{id:'b',text:'B'}],correctOptionId:'a',media}]});
test('trim validation preserves exact bounds, legacy playback and rejects malformed clips',()=>{
 assert.equal(trim.validate(undefined),undefined);
 assert.deepEqual(trim.validate({start:1.25,end:4.5}),{start:1.25,end:4.5});
 for(const value of [{start:-1,end:3},{start:2,end:2},{start:3,end:2},{start:Infinity,end:null},{start:0,end:NaN},{start:'1',end:2},[]])assert.throws(()=>trim.validate(value));
 for(const type of ['audio','video']){const media={type,url:'https://example.com/clip',trim:{start:1,end:3}};assert.deepEqual(game.validateGame(quiz(media)).questions[0].media.trim,media.trim);}
 assert.throws(()=>game.validateGame(quiz({type:'audio',url:'https://example.com/a',trim:{start:5,end:2}})),/trim/i);
});
test('timestamps support seconds and minute/hour notation without silently accepting bad values',()=>{
 assert.equal(trim.parseTime('1:02.5'),62.5);assert.equal(trim.parseTime('1:02:03.125'),3723.125);assert.equal(trim.parseTime('12.25'),12.25);
 for(const value of ['', '-1','1:65','one','1:2:3:4'])assert.equal(trim.parseTime(value),null);
 assert.equal(trim.formatTime(62.5),'1:02.5');
});
