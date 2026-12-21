import 'dotenv/config';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 7000);
const app = createApp();

app.listen(PORT, () => {
  console.log(`Stremio Dual Subtitle Addon running at http://localhost:${PORT}`);
  console.log(`Configure UI : http://localhost:${PORT}/configure`);
  console.log(`Manifest URL : http://localhost:${PORT}/manifest.json`);
});
