import fs from 'node:fs';
import path from 'node:path';

const SALIDA = 'PROYECTO_COMPLETO.md';

// Carpetas y archivos que NO queremos incluir (por tamaño o seguridad)
const IGNORAR_CARPETAS = new Set(['node_modules', '.next', '.git', '.stackblitz']);
const IGNORAR_ARCHIVOS = new Set([
  '.env',
  '.env.local',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  SALIDA,
  'exportar.mjs'
]);
const EXTENSIONES_VALIDAS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.css', '.md']);

let contenidoFinal = `# Contexto Completo del Proyecto (Next.js + Gemini)\n\n`;
contenidoFinal += `Este archivo contiene la estructura y el código fuente actual del proyecto para continuar el desarrollo.\n\n`;

function recorrerDirectorio(dirActual) {
  const entradas = fs.readdirSync(dirActual, { withFileTypes: true });

  for (const entrada of entradas) {
    const rutaCompleta = path.join(dirActual, entrada.name);
    const rutaRelativa = path.relative(process.cwd(), rutaCompleta);

    if (entrada.isDirectory()) {
      if (!IGNORAR_CARPETAS.has(entrada.name)) {
        recorrerDirectorio(rutaCompleta);
      }
    } else if (entrada.isFile()) {
      const ext = path.extname(entrada.name);
      if (!IGNORAR_ARCHIVOS.has(entrada.name) && EXTENSIONES_VALIDAS.has(ext)) {
        const codigo = fs.readFileSync(rutaCompleta, 'utf8');
        const lenguaje = ext.replace('.', '');
        contenidoFinal += `---\n### Archivo: \`${rutaRelativa}\`\n\`\`\`${lenguaje}\n${codigo}\n\`\`\`\n\n`;
      }
    }
  }
}

recorrerDirectorio(process.cwd());
fs.writeFileSync(SALIDA, contenidoFinal, 'utf8');

console.log(`✅ ¡Listo! Todo tu proyecto se ha guardado en: ${SALIDA}`);
console.log(`🔒 Nota: Tu archivo .env.local fue excluido automáticamente por seguridad.`);