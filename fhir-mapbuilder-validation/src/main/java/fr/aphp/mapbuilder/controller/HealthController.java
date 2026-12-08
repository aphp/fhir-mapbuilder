package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.engine.EngineHolder;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final EngineHolder engineHolder;

    public HealthController(EngineHolder engineHolder) {
        this.engineHolder = engineHolder;
    }

    @GetMapping("/health")
    public ResponseEntity<String> health() {
        if (engineHolder.isReady()) {
            String message = "Application is running and fully initialized!";
            return ResponseEntity.ok(message);
        } else {
            String message = "Application is starting up. Initialization in progress.";
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(message);
        }
    }
}
