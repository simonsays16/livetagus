"use strict";
// Horas da IP e dos horários são hora de Lisboa SEM fuso. O processo tem de
// correr em Europe/Lisbon, seja qual for o fuso da máquina. É o primeiro
// require de tudo.
process.env.TZ = "Europe/Lisbon";
