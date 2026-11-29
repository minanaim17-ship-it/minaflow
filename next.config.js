/** @type {import('next').NextConfig} */
module.exports = { async headers(){ return [{ source:'/sw.js', headers:[{key:'Cache-Control',value:'no-cache'}] }] } }
