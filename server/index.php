<?php
// Sends the game's page with a header that makes browsers check for a new version on every visit.
header('Cache-Control: no-cache');
header('Content-Type: text/html; charset=utf-8');
readfile(__DIR__ . '/index.html');
