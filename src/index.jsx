import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { iniciarSemAutopreenchimento } from './utils/semAutopreenchimento';

// Sem sugestões de preenchimento do navegador (Safari, Chrome) nos campos.
iniciarSemAutopreenchimento();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
