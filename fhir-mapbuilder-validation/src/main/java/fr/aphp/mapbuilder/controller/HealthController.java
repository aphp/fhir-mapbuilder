package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.engine.EngineHolder;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final EngineHolder engines;

    public HealthController(EngineHolder engines) {
        this.engines = engines;
    }

    @GetMapping("/health")
    public ResponseEntity<String> health() {
        if (engines.isReady()) {
            String message = "Application is running and fully initialized!";
            return ResponseEntity.ok(message);
        } else {
            String message = "Application is starting up. Initialization in progress.";
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(message);
        }
    }
}
