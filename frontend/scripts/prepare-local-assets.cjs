const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),destination=path.join(root,'src','static','ocr');
fs.mkdirSync(path.join(destination,'core'),{recursive:true});fs.mkdirSync(path.join(destination,'lang'),{recursive:true});
const copied=[];
function copy(source,target){fs.copyFileSync(source,target);copied.push({file:path.relative(destination,target).replaceAll('\\','/'),sha256:crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')});}
copy(path.join(root,'node_modules/tesseract.js/dist/worker.min.js'),path.join(destination,'worker.min.js'));
const core=path.join(root,'node_modules/tesseract.js-core');
for(const name of fs.readdirSync(core))if(name.endsWith('.wasm')||name.endsWith('.wasm.js'))copy(path.join(core,name),path.join(destination,'core',name));
for(const language of ['eng','chi_sim'])copy(path.join(root,`node_modules/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`),path.join(destination,`lang/${language}.traineddata.gz`));
copy(path.join(root,'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),path.join(destination,'pdf.worker.min.mjs'));
function copyTree(source,target){fs.mkdirSync(target,{recursive:true});for(const entry of fs.readdirSync(source,{withFileTypes:true})){const from=path.join(source,entry.name),to=path.join(target,entry.name);if(entry.isDirectory())copyTree(from,to);else copy(from,to);}}
for(const directory of ['cmaps','standard_fonts','wasm'])copyTree(path.join(root,'node_modules/pdfjs-dist',directory),path.join(destination,directory));
fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(copied,null,2));
console.log(`Local OCR assets ready: ${copied.length} files; workers and models use the application origin.`);
