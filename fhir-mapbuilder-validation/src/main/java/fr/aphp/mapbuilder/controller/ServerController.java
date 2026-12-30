package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.lifecycle.ServerConsumers;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** What a window has to know before it offers to restart the server, or does it (ADR 0013). */
@RestController
public class ServerController {

    private final ServerConsumers consumers;
    private final String launchId;

    public ServerController(ServerConsumers consumers, @Value("${mapbuilder.launch-id:#{null}}") String launchId) {
        this.consumers = consumers;
        this.launchId = launchId;
    }

    /**
     * @param consumers the identifiers of the server consumers
     * @param launchId what the extension gave when it launched the server, which only the extension reads; null for a
     *     jar started by hand
     */
    public record ServerState(List<String> consumers, String launchId) {
        public ServerState {
            consumers = List.copyOf(consumers);
        }
    }

    @GetMapping("/server")
    public ServerState server() {
        return new ServerState(consumers.ids(), launchId);
    }
}
