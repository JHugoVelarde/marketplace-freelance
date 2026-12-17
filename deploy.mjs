import { execSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const rl = createInterface({ input, output });

function runCommand(command) {
  try {
    // stdio: 'inherit' permite ver los colores y la salida original de git en la consola
    execSync(command, { stdio: 'inherit' });
  } catch (error) {
    console.error(`\n❌ Error al ejecutar: "${command}"`);
    rl.close();
    process.exit(1);
  }
}

async function main() {
  console.log('\n--- 1. Ejecutando git status ---');
  runCommand('git status');
  await rl.question('\n⏸️  Revisa el estado arriba y presiona [Enter] para continuar con "git add ."...');

  console.log('\n--- 2. Ejecutando git add . ---');
  runCommand('git add .');
  console.log('✅ Archivos añadidos al staging.');
  await rl.question('\n⏸️  Presiona [Enter] para continuar al commit...');

  console.log('\n--- 3. Creando commit ---');
  let commitMessage = '';
  while (!commitMessage.trim()) {
    commitMessage = await rl.question('📝 Escribe el mensaje del commit: ');
    if (!commitMessage.trim()) {
      console.log('⚠️  El mensaje no puede estar vacío.');
    }
  }

  // Escapamos las comillas dobles en caso de que el usuario las incluya en el mensaje
  const safeMessage = commitMessage.trim().replace(/"/g, '\\"');
  runCommand(`git commit -m "${safeMessage}"`);

  console.log('\n--- 4. Ejecutando git push origin main ---');
  runCommand('git push origin main');

  console.log('\n🚀 ¡Proceso completado con éxito!');
  rl.close();
}

main();