package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.lifecycle.ServerConsumers;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The declarations of the server consumers (ADR 0013). An unknown consumer that withdraws is no error, so 404 only comes
 * from a server that has no such endpoint: the extension relies on it.
 */
@RestController
@RequestMapping("/consumers/{id}")
@ResponseStatus(HttpStatus.NO_CONTENT)
public class ConsumersController {

    private final ServerConsumers consumers;

    public ConsumersController(ServerConsumers consumers) {
        this.consumers = consumers;
    }

    /** Declares the consumer, or renews its declaration. */
    @PutMapping
    public void declare(@PathVariable String id) {
        consumers.declare(id);
    }

    @DeleteMapping
    public void withdraw(@PathVariable String id) {
        consumers.withdraw(id);
    }
}
