require('esbuild').buildSync({ entryPoints: ['auth-client.js'], bundle: true, minify: true,
  platform: 'browser', outfile: 'public/auth-client.js', legalComments: 'eof' });
require('esbuild').buildSync({entryPoints:['socket.io-client'],platform:'node',bundle:true,outfile:'scripts/fixture-client.cjs'});
