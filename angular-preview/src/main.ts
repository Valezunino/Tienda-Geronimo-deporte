import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { App } from './app/app';
bootstrapApplication(App, {providers:[provideHttpClient()]})
  .catch(error=>console.error('No se pudo iniciar Gerónimo Angular', error));
